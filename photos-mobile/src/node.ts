/**
 * Assembling the phone as a sync peer (item 12).
 *
 * ## What this is, and what it deliberately is not
 *
 * This wires the existing engine to the phone's adapters and nothing more.
 * There is no phone-specific sync logic here, and there should never be: the
 * exchange, the watermarks, the residency decision and the transfer rules are
 * the same on every node, and a second implementation "for mobile" is how two
 * nodes come to disagree about what they have.
 *
 * The phone differs in three ways, all of them *configuration*:
 *
 * 1. **It is not the cloud node.** `starkeep/no-cloud` forbids the cloud and
 *    says nothing about a handset, so `isCloudNode` is false and such records
 *    are held freely — reading the constraint as "nobody may hold this" would
 *    turn a privacy preference into data loss.
 * 2. **Its ceiling is lower.** The platform's phone row receives image
 *    stand-ins up to 1280 pixels and no video or audio stand-ins, so a phone
 *    with 8 GB against a 60k-item library holds the library it can show and
 *    fetches the rest when asked.
 * 3. **Its rounds are smaller.** See {@link MOBILE_MAX_BYTES}.
 *
 * Uploads are not configuration either. The engine's uploader drains a queue
 * beside the rounds with the same tiers, order and lanes on every node; this
 * node only decides when it runs. See {@link MobileNode.uploads}.
 */

import { createHLCClock, type StarkeepId } from "@starkeep/protocol-primitives";
import {
  boundUserId,
  libraryUserSegment,
  registerAppSyncableNamespace,
  SqliteAppSyncableApplier,
  SqliteAppSyncableNamespaceStore,
  SqliteDatabaseAdapter,
  type AppSyncableDeclaration,
  type LocalMigrateOptions,
  type SqliteDriver,
} from "@starkeep/storage-sqlite";
import { createAppSpecificFactory } from "@starkeep/common-data-api";
import { PHOTOS_APP_ID, photosSyncableSchema } from "@starkeep/photos-info";
import {
  createLibrarySettings,
  createSqliteDeploymentSettingsCache,
  createSyncEngine,
  createSqliteSyncStateStore,
  createSqliteUploadQueueStore,
  createResidencyManager,
  createUploadTarget,
  NO_CLOUD_LABEL_KEY,
  residencyHooks,
  runAcquisition,
  scanForAcquirable,
  STARKEEP_LABEL_APP_ID,
  uploadTierOf,
  type AcquisitionOutcome,
  type BlobCandidate,
  type LibrarySettings,
  type ReplicaProbe,
  type ResidencyManager,
  type FreeUpSpaceReport,
  type HashFileParts,
  SyncVersionMismatchError,
  type SyncEngine,
  type SyncOptions,
  type SyncResult,
  type VerifyResult,
  type SyncTransport,
  type UploaderStats,
  type UploadItem,
} from "@starkeep/sync-engine";
import type { ConfiguredCeilings, DataRecord, SyncDownCeilings } from "@starkeep/protocol-primitives";
import type { DatabaseAdapter, ObjectStorageAdapter } from "@starkeep/storage-adapter";
import { createSqliteMediaAliasStore, type MediaAliasStore } from "./media/media-alias";
import { createSqliteMotionIndexStore, type MotionIndexStore } from "./media/motion-index";
import {
  createSqliteScanCursorStore,
  DERIVATION_CURSOR_TABLE,
  FULL_DERIVATION_CURSOR_TABLE,
  type ScanCursorStore,
} from "./work/scan-cursor";
import {
  createSqliteImportCursorStore,
  IMPORT_FLOOR_TABLE,
  VIDEO_DURATION_CURSOR_TABLE,
  type ImportCursorStore,
} from "./media/import-cursor";
import { DeviceMediaObjectStorage } from "./storage/device-media-storage";
import { bindPhoneLibrary, type MovableObjectStorage } from "./library-binding";
import { moveFilesLeftBehind, movingWhatItCan, PHONE_MIGRATIONS } from "./db/phone-migrations";
import { ceilingsOf, createDeviceSettingsStore, type DeviceSettings } from "./device-settings";
import type { ExpoFileSystem } from "./storage/expo-object-storage";
import {
  createSyncTraceStore,
  stopReasonOf,
  type SyncTraceRound,
  type SyncTrigger,
} from "./work/sync-trace";
import { createChannelSyncStateStore } from "./work/channel-sync-state";
import { createChangeSender } from "./work/send-changes";
import { limitAnswers } from "./answer-limit";
import { createDownloadStop } from "./download-stop";
import { REAL_TIMERS, type Timers } from "./deadline";
import type { NoticeCloud } from "./work/notices";
import { createVersionGate, type VersionGate, type VersionGateOptions } from "./work/version-gate";
import { createImportGateStore, importGateOf, type ImportGate } from "./media/import-gate";
import { createCaptionStore, type CaptionStore } from "./photos/captions";
import { createAlbumStore, type AlbumStore } from "./photos/albums";

/**
 * Byte budget for one exchange round's downloads on a phone, and for one
 * acquisition pass.
 *
 * Uploads no longer spend it: they run in the engine's uploader, beside the
 * round. Downloads still do, and on this channel they are photos: at ~3 MB
 * each this is three or four of them, roughly fifteen seconds on a mobile link. Constraint 2 of the phase — no work item may assume more
 * than a few seconds — is not a suggestion on a handset, because the OS decides
 * when the app stops, and a round that takes a minute is a round that gets
 * abandoned partway over and over, making progress impossible rather than
 * merely slow.
 *
 * Counting items instead would be the wrong unit: six photos is 18 MB and six
 * captions is nothing. Smaller rounds mean more round trips, which is the right
 * trade when the alternative is a round trip that never completes — and the
 * watermark makes an abandoned round free to retry, so the only cost of being
 * wrong in this direction is bandwidth.
 *
 * One item larger than this still ships alone; see `SyncEngineOptions.maxBytes`.
 * That is what keeps a 400 MB video from stalling the channel forever.
 */
export const MOBILE_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Item cap for one round, which binds only on rows carrying no blobs.
 *
 * Well above what {@link MOBILE_MAX_BYTES} implies for photos, deliberately:
 * two hundred labels is a small request, and splitting it across rounds would
 * be pure round-trip overhead for no durability gain.
 */
export const MOBILE_MAX_ITEMS = 200;

/**
 * Concurrent downloads per round. Below the engine's default of 4 because
 * every in-flight transfer costs memory and a handset has little to spare.
 * Uploads use the uploader's own lanes, the same on every node.
 */
export const MOBILE_TRANSFER_CONCURRENCY = 3;

/**
 * Records the catalogue scan looks at in one unit of work.
 *
 * Sized by the same constraint as everything else here — a few seconds — and
 * generous, because a unit is a keyed resident-set lookup and a label read per
 * record, with no network and no storage probe. A 60k-item library is a few
 * dozen of these, spread over whatever windows the OS grants.
 */
export const MOBILE_SCAN_RECORDS = 2000;

const DRIVE_CHANNEL: SyncChannel = "starkeep-drive";

export interface MobileNodeOptions {
  readonly nodeId: string;
  /** Where op-sqlite should put the database. */
  readonly databasePath: string;
  readonly sqliteDriver: SqliteDriver;
  /**
   * How opening the database brings it up to what this build reads. The app
   * passes its build, which the database records beside each upgrade, and
   * the copies of the database before an upgrade that changes stored data.
   * Tests inject upgrades that no release holds yet.
   */
  readonly migrate?: Pick<LocalMigrateOptions, "build" | "copies" | "migrations" | "appMigrations">;
  /**
   * This node's own files. One that can move a key prefix lets binding rename
   * the `local` user segment on disk, and lets an upgrade rename the folder of
   * common data. One that cannot holds nothing binding needs to move, and
   * opens no library from before that upgrade.
   */
  readonly localObjectStorage: ObjectStorageAdapter & Partial<MovableObjectStorage>;
  /**
   * The cloud, reached over whatever transport the shell supplies.
   *
   * **Optional, and its absence is a supported way to run** — not a degraded
   * one. A handset with no session holds its own photos, imports them, indexes
   * them and answers every question about them; what it cannot do is exchange
   * with anyone. Requiring a transport here said the opposite: that no node
   * exists until there is a cloud to talk to, which is the sign-in gate the
   * rest of this app spent two revisions removing, re-appearing as a type.
   *
   * Supplied together or not at all: a transport with no remote object storage
   * could ship metadata and then fail every blob transfer, which is a worse
   * state than being offline because it looks like it is working.
   */
  readonly cloud?: {
    readonly transport: SyncTransport;
    readonly remoteObjectStorage: ObjectStorageAdapter;
    /**
     * The cloud's public health route, which names its sync version. Nothing
     * syncs before it has answered, or while the versions differ. `version`
     * is this phone's own, which only tests set. See `work/version-gate.ts`.
     */
    readonly health: Pick<VersionGateOptions, "url" | "fetch" | "version">;
    /**
     * The deployment's settings document from the Drive channel's settings
     * route, or null when none is set. Throws when the cloud cannot answer.
     */
    readonly readDeploymentSettings: () => Promise<unknown>;
    /**
     * The user this phone syncs for: the signed-in token's `sub`. Throws when
     * it cannot be learned yet.
     */
    readonly readSyncUser: () => Promise<{ readonly userId: string | null }>;
    /**
     * Photos' own channel, `<cloud>/apps/photos`, which carries its private
     * rows: captions, titles and date overrides. Absent, the node syncs the
     * Drive channel alone.
     */
    readonly photos?: {
      readonly transport: SyncTransport;
      readonly remoteObjectStorage: ObjectStorageAdapter;
    };
    /** Where an open app learns that the cloud changed. Absent, it asks on a timer alone. */
    readonly notices?: NoticeCloud;
  };
  /**
   * The platform's whole-and-parts file hasher. "Free up space" proves a large
   * video uploaded in parts by rehashing this phone's copy, and only native
   * code reads a file that size without holding it whole.
   */
  readonly hashFileParts?: HashFileParts;
  /**
   * This device's sync-down ceilings — the largest stand-in per category it
   * receives without being asked. The platform's phone row unless the person
   * changed it: 1280-pixel images, and no video stand-ins.
   */
  readonly ceilings?: SyncDownCeilings;
  readonly wallClock?: () => number;
  /**
   * What the limit on the cloud's answers, the version gate and the retries of
   * {@link MobileNode.sendChanges} wait on. The app passes
   * timers that also fire in the background. See `work/native-timers.ts`.
   */
  readonly timers?: Timers;
  /**
   * Let this node's object storage read the device's own camera roll.
   *
   * Supplying this turns on aliasing: import records a photo without copying
   * its bytes, and the blob for such a record resolves to the MediaStore asset
   * that already holds them (`media/media-alias.ts`). Absent — on a laptop,
   * or in a test that does not care — the node behaves exactly as before.
   *
   * The wrapping happens *here* rather than at the app's edge because the alias
   * table lives in this node's database, which does not exist until this
   * function creates it. Handing the caller a half-built object storage to
   * finish assembling later would put the one invariant that matters — that the
   * engine and the importer see the *same* view of what this node holds — in
   * the caller's hands.
   */
  readonly deviceMedia?: {
    readonly fs: ExpoFileSystem;
  };
}

/**
 * The two channels this phone syncs, by the id the cloud knows each under:
 * Drive's, with the photos, and Photos' own, with the captions and albums.
 */
export type SyncChannel = "starkeep-drive" | typeof PHOTOS_APP_ID;

/**
 * Hears of each finished exchange. `settled` is false when the exchange threw,
 * stalled, or was held back because the sync versions differ.
 */
export type ChannelEndListener = (channel: SyncChannel, settled: boolean) => void;

export interface MobileNode {
  readonly databaseAdapter: DatabaseAdapter;
  /**
   * How far background import has walked the camera roll, or null when this
   * node does not read one.
   *
   * Lives here for the same reason {@link MobileNode.mediaAliases} does: the
   * table is in this node's database, which does not exist until
   * `createMobileNode` builds it. Exposed rather than held privately because
   * both the background tick and the foreground catch-up pass it to import.
   * The walk starts no further back than the release's reach, which bounds the
   * camera-roll backfill. See `media/import-cursor.ts`.
   */
  readonly importCursor: ImportCursorStore | null;
  /**
   * How far back import has walked, or null when this node reads no camera
   * roll. A release that widens the reach compares against it and walks back
   * over the gap once. See `reachImportCursor`.
   */
  readonly importFloor: ImportCursorStore | null;
  /**
   * How far the duration backfill has walked the camera roll's videos, or null
   * when this node does not read one.
   *
   * A second watermark rather than a reuse of {@link MobileNode.importCursor},
   * because the two walk the same field for opposite reasons: import walks
   * forward from "now" to notice what is new, and the backfill walks forward
   * from the beginning of the roll to repair clips imported before a record
   * carried a duration. See `backfillVideoDurations`.
   */
  readonly videoDurationCursor: ImportCursorStore | null;
  /**
   * How far the derivation sweep has walked this device's own originals, or
   * null when this node reads no camera roll.
   *
   * Persisted rather than held in a window, and that is the whole reason it
   * exists: a background window derives a handful of records, and a sweep that
   * restarted at the beginning of the alias table each time would re-read the
   * same pages forever and never reach the records at the far end. The
   * acquisition scan's cursor makes the same argument about the same problem;
   * this is a second table of the same shape. See `work/scan-cursor.ts`.
   */
  readonly derivationCursor: ScanCursorStore | null;
  /**
   * How far the full-ladder sweep — 2560 and the canonical — has walked this
   * device's originals, or null when this node reads no camera roll. Its own
   * table, because it walks the same aliases at a different pace, and one
   * cursor would make each sweep skip what the other reached.
   */
  readonly fullDerivationCursor: ScanCursorStore | null;
  /** This device's sync-down ceilings, as stored. */
  deviceSettings(): DeviceSettings;
  /**
   * Change this device's sync-down ceilings for the categories given; the rest
   * keep their values. Takes effect at once and removes nothing: a raised
   * ceiling reaches earlier-declined stand-ins through the next catalogue scan,
   * which restarts from the top.
   */
  setCeilings(change: ConfiguredCeilings): DeviceSettings;
  /**
   * Where the video inside a Motion Photo is, or null when this node reads no
   * camera roll.
   *
   * Exposed for the same reason the alias table is: the import loop writes it
   * and the viewer reads it, and the table lives in this node's database, which
   * does not exist until `createMobileNode` builds it.
   *
   * Deliberately invisible to the sync engine. The row describes a byte range
   * inside a blob the engine already moves whole, and teaching the engine that a
   * record has an inside would be the first crack in the seam that keeps mobile
   * a configuration of the node rather than a fork of it.
   */
  readonly motionIndex: MotionIndexStore | null;
  /**
   * What this node holds — including, when `deviceMedia` was supplied, the
   * camera-roll assets it has aliased rather than copied.
   */
  readonly objectStorage: ObjectStorageAdapter;
  /**
   * The alias table, or null when this node does not read a camera roll.
   *
   * Exposed because the import loop writes to it and the residency inspector
   * reads it. It is deliberately *not* something the sync engine can see: an
   * aliased blob is `resident` through `localStorage.has()` like any other, and
   * teaching the engine otherwise would be the first crack in the seam that
   * keeps mobile a configuration of the node rather than a fork of it.
   */
  readonly mediaAliases: MediaAliasStore | null;
  /**
   * Null when no cloud was supplied, which is the ordinary state of a handset
   * nobody has signed in on. Everything else on this node works regardless.
   */
  readonly engine: SyncEngine | null;
  /**
   * The engine on Photos' own channel, which carries its private rows, or null
   * when the cloud supplied no such channel. See {@link syncPhotos}.
   */
  readonly photosEngine: SyncEngine | null;
  /**
   * Photos' captions on this phone. Readable on every node; editable once the
   * Photos channel has completed a pull. See `photos/captions.ts`.
   */
  readonly captions: CaptionStore;
  /**
   * Photos' albums on this phone: rows in Photos' `albums` table and a label
   * on each member. Editable on every node, signed in or not; a change ships
   * with the next sync. See `photos/albums.ts`.
   */
  readonly albums: AlbumStore;
  /**
   * Whether this library may import from the camera roll yet. A fresh library
   * waits for a sign-in and the first pull's rows, or for the person's choice
   * to import without waiting. See `media/import-gate.ts`.
   */
  importGate(): ImportGate;
  /** Record the person's choice to import without waiting for the first pull. Opens the gate. */
  importWithoutPull(): void;
  /**
   * The engine's uploader, behind this node's library binding, or null with no
   * cloud.
   *
   * Not serialized behind the engine lock: the uploader writes only its own
   * tables, which no round reads, so a sync and the uploads run side by side.
   * Every call binds the library first, because a file's key carries the
   * user's segment and binding rewrites it.
   */
  readonly uploads: MobileUploads | null;
  /**
   * The user segment every key this node writes carries: the user a cloud
   * bound the library to, or `local` until one does. Read on every write,
   * because binding happens while the node runs, before its first sync.
   */
  userId(): string;
  /**
   * The deployment's settings, as this node last read them from the cloud.
   * The phone stamps originals with these values, and reads each original's
   * target from the original's stamp.
   */
  readonly librarySettings: LibrarySettings;
  /**
   * Whether the phone and the cloud run the same sync version, or null with no
   * cloud. While they differ, every sync and upload answers as it does with no
   * cloud, and what waits stays queued. The next sync after the side that was
   * behind updates finds equal versions and runs, without a restart.
   */
  readonly syncVersion: Pick<VersionGate, "state" | "onChange" | "check"> | null;
  /** This node's residency: its ceilings and what it holds. */
  readonly residency: ResidencyManager;
  /**
   * Run one exchange round. Safe to abandon; the watermark makes it resumable.
   *
   * Returns null on a node with no cloud rather than throwing. A caller
   * scheduling background work should not have to know whether this device has
   * ever been signed in, and the alternative — an exception on the ordinary
   * offline path — is how a job queue learns to swallow exceptions.
   *
   * Serialized against {@link sync} and {@link verify}: all three read, modify
   * and write the same sync state, and two at once let the later write clobber
   * a repair floor the earlier one was relying on. A second caller waits rather
   * than racing.
   */
  exchange(): Promise<unknown>;
  /**
   * Sync until both directions are drained, pulling before pushing.
   *
   * What a user means by "sync now". A single round moves at most one round's
   * budget, so a first upload of a real library needs hundreds of them — one
   * per tap is not a sync, it is a progress bar with a manual crank.
   *
   * Same null-on-no-cloud contract as {@link exchange}, and equally safe to
   * abandon: each round persists its own watermarks, so backgrounding the app
   * mid-loop costs at most the round in flight.
   *
   * Every round, and why the sync stopped, goes to the sync trace under
   * `trigger`. See {@link syncTrace}.
   *
   * With `downloadFiles: false`, both channels move their rows and labels and
   * download no file, for a metered connection. The files stay owed, and the
   * next sync without it downloads them.
   */
  sync(options?: SyncOptions & { readonly trigger?: SyncTrigger }): Promise<SyncResult | null>;
  /**
   * Sync Drive's channel alone, until drained: {@link sync} without its second
   * half, under the same contract.
   */
  syncDrive(options?: SyncOptions & { readonly trigger?: SyncTrigger }): Promise<SyncResult | null>;
  /**
   * Sync Photos' own channel alone, until drained. Rows only: the channel
   * downloads no private files, so it may run on any network.
   *
   * {@link sync} runs it after the Drive channel; this runs it without the
   * Drive channel, for a metered network and for a caption just saved. Its own
   * engine, so it serializes against itself and not against Drive's rounds.
   * Resolves null on a node with no Photos channel.
   */
  syncPhotos(options?: SyncOptions & { readonly trigger?: SyncTrigger }): Promise<SyncResult | null>;
  /**
   * Hear of each exchange of {@link sync}, {@link syncDrive} and
   * {@link syncPhotos} as it ends, whoever asked for it: a timer, a caption, an
   * album's change. An exchange that its caller aborted reports nothing.
   * Returns an unsubscribe.
   */
  onChannelEnd(listener: ChannelEndListener): () => void;
  /** Where an open app learns that the cloud changed, or null with no cloud. See `work/notices.ts`. */
  readonly notices: NoticeCloud | null;
  /**
   * Whether the channel holds a change that no exchange has carried and that
   * nothing else sends: a stand-in this phone made, until an exchange that
   * started afterwards settles.
   */
  owesChange(channel: SyncChannel): boolean;
  /**
   * Send this phone's rows and labels to the cloud now, on any network, and
   * download no file. For a change that visitors of a public link see. Returns
   * at once, and many calls share one sync. See `work/send-changes.ts`.
   */
  readonly sendChanges: () => void;
  /**
   * The most recent sync rounds this node ran, newest first. See
   * `work/sync-trace.ts`.
   */
  syncTrace(limit: number): SyncTraceRound[];
  /**
   * The user this library belongs to, or null while it belongs to nobody yet.
   * A sign-in as anyone else is refused before it is kept: the two libraries
   * must not mix.
   */
  libraryOwner(): string | null;
  /**
   * Work through the acquisition queue: fetch files this device wants and
   * lacks — stand-ins a raised ceiling now covers, bytes that went missing — until the tick's byte cap runs out.
   *
   * Serialized with {@link sync} for the same reason everything else here is —
   * one engine, one operation at a time.
   */
  acquireQueued(options?: { readonly maxBytes?: number }): Promise<AcquisitionOutcome | null>;
  /**
   * Walk a page of the catalogue looking for records this device wants bytes
   * for and has none of, and queue them.
   *
   * A round decides each file once, as the change log offers it. The scan finds
   * what this device wants and lacks now, whatever the round decided then.
   *
   * Bounded and resumable: it takes a page, remembers where it stopped, and
   * carries on from there next time. `complete` is how a caller tells "this
   * device now knows everything it is missing" from "it knows about the first
   * few thousand".
   */
  scanForAcquirable(options?: {
    readonly maxRecords?: number;
  }): Promise<{ readonly queued: number; readonly complete: boolean }>;
  /**
   * Compare row counts with the cloud and arm a repair for anything it lacks.
   *
   * Answers the question a watermark cannot: a coverage watermark is a
   * timestamp per author, so it can say "caught up" while the cloud is missing
   * a row from the middle of a range — and it can never say *how many* rows are
   * safely off this device, which is the thing a person actually wants to know
   * about a backup.
   *
   * Occasional, not per-sync: a grouped scan on both sides.
   */
  verify(): Promise<VerifyResult | null>;
  /**
   * Fetch the bytes of a record this node holds a row for but not a blob.
   *
   * The reversal half of eliding. An elided record advances the watermark —
   * that is what makes declining a blob a terminal state instead of a
   * permanent retry — so the cloud will never offer those bytes again and no
   * amount of syncing brings them back. This is the only route.
   *
   * Resolves false when there is no cloud to fetch from, when the record has no
   * blob, or when the transfer failed. It does *not* resolve false for a key a
   * sync round is already moving: that call joins the round's transfer and
   * reports its outcome, because "wait a moment" and "it failed" are different
   * answers and the placeholder should only stay for one of them.
   */
  fetchBlob(record: DataRecord): Promise<boolean>;
  /**
   * Record bytes this node produced itself — a stand-in the derivation pass
   * encoded — so the Storage section counts them at once rather than after the
   * next catalogue scan adopts them. The stand-in's record is then owed on
   * Drive's channel; see {@link owesChange}.
   */
  noteDerived(record: DataRecord): Promise<void>;
  /**
   * The person's "Free up space": remove originals — and, in the wider scope,
   * stand-ins above this device's ceiling — largest first, each only after the
   * cloud is proved to hold it, its original and the original's canonical
   * stand-in. The one path that removes a file from this device; nothing calls
   * it on a timer.
   *
   * Photos taken on this device are aliases into the camera roll, so they cost
   * this device nothing and are never removed here.
   */
  freeUpSpace(request: {
    readonly bytes: number;
    readonly scope: "originals" | "originals-and-above-ceiling";
    readonly dryRun?: boolean;
  }): Promise<FreeUpSpaceReport>;
  /**
   * What this node holds, by kind of file.
   *
   * The numbers behind the Storage section. Reads the index rather than probing
   * storage — asking the filesystem per record is hundreds of thousands of
   * calls once stand-ins land.
   */
  storageReport(): StorageReport;
  close(): Promise<void>;
}

/** The phone's handle on the engine's uploader. See {@link MobileNode.uploads}. */
export interface MobileUploads {
  /** Run continuously: the app is in the foreground on an unmetered network. */
  start(): Promise<void>;
  /** Start nothing new. Transfers in flight finish. */
  stop(): void;
  /** Run until nothing is ready to send or the signal aborts: a background window. */
  drain(options?: {
    readonly signal?: { readonly aborted: boolean };
    readonly deadlineAt?: number;
  }): Promise<UploaderStats>;
  stats(): UploaderStats;
  onChange(listener: (stats: UploaderStats) => void): () => void;
  /** New files may exist, or the network came back. */
  nudge(): void;
  /**
   * Send the files of these records now, on any network, one after another in
   * this order. For the few small files that somebody waits for: the uploads
   * above keep every other file to their own conditions.
   *
   * Answers how many files went up. A file that the cloud holds is not sent
   * again, and neither is one that this phone lacks, or that the member keeps
   * out of the cloud. The queue keeps its entries, and drops each once the cloud
   * says that it holds the file. While the uploads above run, both can send the
   * same file. The first file that does not get through ends the sending.
   * Rejects when the cloud cannot be asked.
   */
  sendNow(recordIds: readonly StarkeepId[]): Promise<number>;
}

export interface StorageReport {
  /**
   * Bytes held per resident-set group: `stand-in:<category>`,
   * `original:<category>` for an original a stand-in can replace, and `kept`
   * for every file no stand-in can replace.
   */
  readonly groups: Readonly<Record<string, number>>;
  readonly heldBytes: number;
}

/** A record in the shape the residency decision reads. */
function candidateOf(record: DataRecord): BlobCandidate {
  return {
    recordId: record.id,
    objectStorageKey: record.objectStorageKey,
    sizeBytes: record.sizeBytes,
    type: record.type,
    parentId: record.parentId,
    appId: null,
    standInRole: record.standInRole ?? null,
    fidelity: record.fidelity ?? null,
  };
}

/**
 * Build the phone's node.
 *
 * Everything injected rather than constructed: the op-sqlite driver, the object
 * storage and the transport are the three things that genuinely need React
 * Native, and taking them as arguments is what lets the whole assembly run in
 * Node against fakes — including a real sync exchange, which is otherwise the
 * kind of thing nobody finds out about until a device is in hand.
 */
export async function createMobileNode(options: MobileNodeOptions): Promise<MobileNode> {
  const files = movableStorage(options);
  const databaseAdapter = new SqliteDatabaseAdapter({
    path: options.databasePath,
    driver: options.sqliteDriver,
    migrate: {
      appMigrations: PHONE_MIGRATIONS,
      ...(files ? { objects: movingWhatItCan(files) } : {}),
      ...options.migrate,
      store: { subject: "The phone's library", prefix: "local.sqlite" },
      // The device log is the only place that says what an update did.
      onEvent: (event) => {
        if (event.type === "line") console.log(`[library] ${event.message}`);
        else console.log(`[library] local.sqlite: upgrading to ${event.migration}.`);
      },
    },
  });
  await databaseAdapter.init();
  if (files) moveFilesLeftBehind(files);
  try {
    return await assembleNode(options, databaseAdapter);
  } catch (err) {
    // The caller may try again, on a connection of its own.
    await databaseAdapter.close();
    throw err;
  }
}

/** The node's files as something that can move a key prefix, or null. */
function movableStorage({ localObjectStorage }: MobileNodeOptions): MovableObjectStorage | null {
  return localObjectStorage.movePrefix ? (localObjectStorage as MovableObjectStorage) : null;
}

async function assembleNode(
  options: MobileNodeOptions,
  databaseAdapter: SqliteDatabaseAdapter,
): Promise<MobileNode> {
  // Photos' private tables, from the manifest the web app installs with, so the
  // phone and the desktop sync into identical tables. Idempotent, so every
  // launch runs it, and a column the manifest gains arrives with the build.
  // Created with or without a cloud: a phone signed out still reads captions
  // it synced before.
  registerAppSyncableNamespace(
    databaseAdapter.getRawDatabase(),
    PHOTOS_APP_ID,
    // The manifest validator checks the column types when the app installs.
    photosSyncableSchema as AppSyncableDeclaration,
  );

  // The alias table is created before anything else touches object storage,
  // because from here on `localObjectStorage` *is* the overlay and every
  // `has()` on it may consult the table.
  const mediaAliases = options.deviceMedia
    ? createSqliteMediaAliasStore({ db: databaseAdapter.getRawDatabase() })
    : null;
  // Built on the same condition as the alias table, because it answers a
  // question only a node that reads a camera roll can ask.
  const importCursor = options.deviceMedia
    ? createSqliteImportCursorStore({ db: databaseAdapter.getRawDatabase() })
    : null;
  // Same shape, its own table. See `MobileNode.importFloor`.
  const importFloor = options.deviceMedia
    ? createSqliteImportCursorStore({ db: databaseAdapter.getRawDatabase(), table: IMPORT_FLOOR_TABLE })
    : null;
  // Same shape, its own table. See `MobileNode.videoDurationCursor`.
  const videoDurationCursor = options.deviceMedia
    ? createSqliteImportCursorStore({
        db: databaseAdapter.getRawDatabase(),
        table: VIDEO_DURATION_CURSOR_TABLE,
      })
    : null;
  // Built on the same condition as the alias table, because the sweep it
  // positions walks that table. See `MobileNode.derivationCursor`.
  const derivationCursor = options.deviceMedia
    ? createSqliteScanCursorStore({
        db: databaseAdapter.getRawDatabase(),
        table: DERIVATION_CURSOR_TABLE,
      })
    : null;
  const fullDerivationCursor = options.deviceMedia
    ? createSqliteScanCursorStore({
        db: databaseAdapter.getRawDatabase(),
        table: FULL_DERIVATION_CURSOR_TABLE,
      })
    : null;
  const settings = createDeviceSettingsStore({ db: databaseAdapter.getRawDatabase() });
  // Built on the same condition, because import is the only writer and import
  // is what a camera roll makes possible. See `media/motion-index.ts`.
  const motionIndex = options.deviceMedia
    ? createSqliteMotionIndexStore({ db: databaseAdapter.getRawDatabase() })
    : null;
  const localObjectStorage =
    mediaAliases && options.deviceMedia
      ? new DeviceMediaObjectStorage({
          inner: options.localObjectStorage,
          aliases: mediaAliases,
          fs: options.deviceMedia.fs,
        })
      : options.localObjectStorage;

  await localObjectStorage.init();

  const clock = createHLCClock({
    nodeId: options.nodeId,
    ...(options.wallClock ? { wallClockFunction: options.wallClock } : {}),
  });

  // The sync state lives in the same database file as the records, through the
  // raw handle. One file rather than two is not tidiness: a phone can be killed
  // between two writes, and a watermark that lives in a different file from the
  // records it describes can be newer than them after a crash — which is
  // exactly the state that makes a record invisible to sync forever.
  const syncState = createSqliteSyncStateStore({
    db: databaseAdapter.getRawDatabase(),
  });
  // In the same file, for the same reason: the trace describes the rounds that
  // moved these watermarks.
  const syncTrace = createSyncTraceStore(databaseAdapter.getRawDatabase());
  const finishTrace = (syncId: string, trigger: SyncTrigger, startedAt: number, reason: string): void => {
    try {
      syncTrace.finish(syncId, trigger, startedAt, reason);
    } catch (err) {
      console.warn(`[sync] could not record a sync's end in the trace: ${String(err)}`);
    }
  };

  // The deployment's settings, read from the cloud and cached in this node's
  // database, so a phone that starts offline still knows the value it last
  // read. A phone with no cloud is the whole library, so the defaults are its
  // value.
  const cloud = options.cloud && limitAnswers(options.cloud, options.timers ?? REAL_TIMERS);
  const librarySettings = createLibrarySettings({
    read: cloud ? () => cloud.readDeploymentSettings() : async () => null,
    cloudConfigured: () => Boolean(cloud),
    cache: createSqliteDeploymentSettingsCache({ db: databaseAdapter.getRawDatabase() }),
  });
  await librarySettings.refresh();

  // Every file no stand-in can replace arrives here; stand-ins arrive up to
  // this device's ceiling; everything else waits to be asked for. Nothing is
  // removed except by the person's "Free up space".
  const residency = createResidencyManager({
    localDb: databaseAdapter.getRawDatabase(),
    databaseAdapter,
    localObjectStorage,
    // A phone is never the cloud node. `starkeep/no-cloud` is a constraint
    // about cloud storage; a handset holding such a record is the intended
    // outcome, not a violation.
    isCloudNode: false,
    ceilings: options.ceilings ?? ceilingsOf(settings.get()),
    standards: () => librarySettings.standards(),
    // A camera-roll photograph is an alias: the overlay answers `has()` for
    // it, but its bytes are the media store's. Removing the key would drop
    // the alias and free nothing, so "Free up space" never offers it.
    ...(mediaAliases ? { borrowsBytes: (key: string) => mediaAliases.get(key) !== null } : {}),
    ...(options.hashFileParts ? { hashFileParts: options.hashFileParts } : {}),
  });

  const downloads = createDownloadStop();
  // No cloud, no engine. Not a stub or an offline transport that queues: there
  // is genuinely nobody to exchange with, and an engine that pretends otherwise
  // would advance watermarks against a peer that does not exist.
  const engine = cloud
    ? createSyncEngine({
        localDatabaseAdapter: databaseAdapter,
        localObjectStorage,
        remoteObjectStorage: downloads.guard(cloud.remoteObjectStorage),
        transport: cloud.transport,
        clock,
        syncState,
        maxBytes: MOBILE_MAX_BYTES,
        maxItems: MOBILE_MAX_ITEMS,
        transferConcurrency: MOBILE_TRANSFER_CONCURRENCY,
        residency: residencyHooks(residency),
        // In the records' own database, for the reason the sync state is:
        // the queue names files those rows describe.
        uploadQueue: createSqliteUploadQueueStore({
          db: databaseAdapter.getRawDatabase(),
          channel: DRIVE_CHANNEL,
        }),
      })
    : null;

  // Photos' own channel: its private rows, and none of the common records,
  // which travel on the Drive channel alone. Scoped to Photos' namespace, as
  // the desktop scopes each of its per-app engines.
  const photosNamespaces = new SqliteAppSyncableNamespaceStore(databaseAdapter.getRawDatabase());
  const photosOnly = {
    get: (appId: string) => (appId === PHOTOS_APP_ID ? photosNamespaces.get(appId) : null),
    list: () => photosNamespaces.list().filter((ns) => ns.appId === PHOTOS_APP_ID),
  };
  const photosApplier = new SqliteAppSyncableApplier(databaseAdapter.getRawDatabase(), photosOnly);
  const photosSyncState = createChannelSyncStateStore(
    databaseAdapter.getRawDatabase(),
    syncState,
    PHOTOS_APP_ID,
  );
  const importGateStore = createImportGateStore(databaseAdapter.getRawDatabase());
  const photosChannel = cloud?.photos;
  const photosEngine = photosChannel
    ? createSyncEngine({
        localDatabaseAdapter: databaseAdapter,
        localObjectStorage,
        remoteObjectStorage: photosChannel.remoteObjectStorage,
        transport: photosChannel.transport,
        clock,
        syncState: photosSyncState,
        syncCommonRecords: false,
        maxBytes: MOBILE_MAX_BYTES,
        maxItems: MOBILE_MAX_ITEMS,
        transferConcurrency: MOBILE_TRANSFER_CONCURRENCY,
        // Rows only. Photos declares private files, but nothing on the phone
        // reads one, and declining every file is what lets this channel run
        // over cellular. A declined file still applies its row.
        residency: { decide: () => ({ decision: "elide", reason: "above-ceiling" }) },
        uploadQueue: createSqliteUploadQueueStore({
          db: databaseAdapter.getRawDatabase(),
          channel: PHOTOS_APP_ID,
        }),
        appSyncableSource: { namespaces: photosOnly, applier: photosApplier },
      })
    : null;

  /**
   * Read the deployment's settings again after each round, so a change made in
   * admin-web reaches this phone's stamps by the next round. A failed read
   * keeps the last value.
   */
  async function afterRound<T>(result: T): Promise<T> {
    await librarySettings.refresh();
    const problems = librarySettings.status().problems;
    if (problems.length > 0) {
      console.warn(`[starkeep:settings] could not read the deployment's settings: ${problems.join("; ")}`);
    }
    return result;
  }

  /**
   * One engine, one operation at a time, as in the local-data-server's
   * `engine-runner.ts`.
   *
   * `syncState` is read-modify-write throughout and has no compare-and-set: a
   * round loads the watermarks, the repair floors and the inbound floors, works
   * out where they should be, and writes them back. Two of those at once
   * compute from the same snapshot and the later write wins — a watermark can
   * go backwards (survivable, it costs a re-ship) and a repair floor can be
   * dropped (not survivable, it is the only record that a hole still needs
   * filling).
   *
   * The open app's schedule, a background window and a button can each start an
   * operation. Serializing here rather than in the callers means the guarantee
   * does not depend on which caller happens to be next.
   *
   * A queue rather than the LDS's coalescing drain: the callers here are a
   * person pressing a button, and someone who presses "Check backup" during a
   * sync wants the check, not a silent no-op.
   */
  const scanCursor = createSqliteScanCursorStore({ db: databaseAdapter.getRawDatabase() });

  let userSegment = libraryUserSegment(databaseAdapter.getRawDatabase());
  let binding: Promise<void> | null = null;
  /**
   * Bind the library to the user this phone syncs for, once per node, before
   * anything is exchanged. Keys then carry that user's segment,
   * as the cloud requires. A cloud that names another user than the
   * library's refuses: the two libraries must not mix. A failure is retried by
   * the next operation, because signing in again is how the person fixes it.
   */
  function ensureBound(): Promise<void> {
    if (!cloud) return Promise.resolve();
    binding ??= (async () => {
      const { userId } = await cloud.readSyncUser();
      if (!userId) throw new Error("The cloud named no user for this phone. Sign in again.");
      const report = bindPhoneLibrary(databaseAdapter.getRawDatabase(), movableStorage(options), userId);
      if (userSegment !== userId || report.movedFiles || report.rewrittenKeys > 0) {
        console.log(
          `[starkeep:binding] bound this library to user ${userId}: ` +
            `${report.movedFiles ? "files moved" : "no files to move"}, ${report.rewrittenKeys} keys rewritten`,
        );
        // The sweeps walk keys in order, and every key just changed its
        // prefix, so each sweep starts again from the top.
        scanCursor.set(null);
        derivationCursor?.set(null);
        fullDerivationCursor?.set(null);
      }
      userSegment = userId;
    })().catch((err: unknown) => {
      binding = null;
      throw err;
    });
    return binding;
  }

  // One gate for both channels: they reach the same cloud.
  const versionGate = cloud
    ? createVersionGate({ ...cloud.health, timers: options.timers ?? REAL_TIMERS })
    : null;

  /**
   * Run `body` if the sync versions match, or answer null as a node with no
   * cloud does. A cloud that refuses `body` for its version closes the gate
   * and reads the same: the screen's banner says why, so no caller has an
   * error to report.
   */
  async function whileVersionsMatch<T>(body: () => Promise<T>, gateOptions?: { now: boolean }): Promise<T | null> {
    if (!versionGate || !(await versionGate.allows(gateOptions))) return null;
    try {
      return await body();
    } catch (err) {
      if (!(err instanceof SyncVersionMismatchError)) throw err;
      versionGate.block(err);
      return null;
    }
  }

  /** One operation at a time on one engine, through `lock`. */
  function queue(): <T>(body: () => Promise<T>) => Promise<T> {
    let lock: Promise<unknown> = Promise.resolve();
    return (body) => {
      // `then(body, body)` rather than `then(body)`: a rejected predecessor
      // must still hand the queue on, or one failed round wedges the node.
      const next = lock.then(body, body);
      lock = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    };
  }
  const serialized = queue();
  // The Photos channel's own queue: its sync state is its own, so its rounds
  // never race Drive's state, and a caption save need not wait for a drain of
  // the photo library.
  const serializedPhotos = queue();

  const channelEndListeners = new Set<ChannelEndListener>();
  /** Tell the listeners how an exchange ended, unless its caller stopped it. */
  function channelEnded(channel: SyncChannel, settled: boolean, signal: SyncOptions["signal"]): void {
    if (signal?.aborted) return;
    for (const listener of channelEndListeners) listener(channel, settled);
  }

  /** {@link channelEnded} for one exchange on one channel, whatever `run` answers or throws. */
  async function reportingEnd(
    channel: SyncChannel,
    signal: SyncOptions["signal"],
    run: () => Promise<SyncResult | null>,
  ): Promise<SyncResult | null> {
    let settled = false;
    try {
      const result = await run();
      settled = result !== null && !result.stalled;
      return result;
    } finally {
      channelEnded(channel, settled, signal);
    }
  }

  /** The stand-ins this phone made, and how many of them Drive's exchanges have carried. */
  let standInsMade = 0;
  let standInsCarried = 0;

  type ChannelSyncOptions = SyncOptions & { readonly trigger?: SyncTrigger };

  /**
   * Run `body` if the sync versions match, with a sync id the trace files its
   * rounds under. A tap does not wait out the minute that one answer holds.
   */
  async function whileSyncMayRun(
    trigger: SyncTrigger,
    body: (syncId: string, startedAt: number) => Promise<SyncResult | null>,
  ): Promise<SyncResult | null> {
    const syncId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const startedAt = Date.now();
    try {
      if (!(await versionGate!.allows({ now: trigger === "button" }))) return null;
    } catch (err) {
      finishTrace(syncId, trigger, startedAt, stopReasonOf(null, false, err));
      throw err;
    }
    return body(syncId, startedAt);
  }

  /** Drive's half of a sync, once the versions are known to match. */
  function runDrive(
    syncId: string,
    startedAt: number,
    { trigger = "button", ...engineOptions }: ChannelSyncOptions,
  ): Promise<SyncResult | null> {
    let roundStartedAt = startedAt;
    return serialized(async () => {
      try {
        await ensureBound();
        const made = standInsMade;
        const exchange = () =>
          engine!.sync({
            ...engineOptions,
            onRound: (round, rounds) => {
              // The rows a fresh library's import waits for have all arrived
              // once the cloud has no more to send. Files keep downloading
              // after this, against their own watermark, and the import does
              // not need them. See `media/import-gate.ts`.
              if (!round.hasMore) importGateStore.markDrivePulled();
              // The trace must never cost a sync its round: a write that fails
              // is a lost line of diagnostics, not a failed upload.
              try {
                syncTrace.recordRound(syncId, trigger, rounds, roundStartedAt, round);
              } catch (err) {
                console.warn(`[sync] could not record a round in the trace: ${String(err)}`);
              }
              roundStartedAt = Date.now();
              engineOptions.onRound?.(round, rounds);
            },
          });
        const result = await downloads.during(engineOptions.signal, exchange);
        const aborted = engineOptions.signal?.aborted ?? false;
        if (!aborted && !result.stalled) standInsCarried = made;
        finishTrace(syncId, trigger, startedAt, stopReasonOf(result, aborted));
        return afterRound(result);
      } catch (err) {
        finishTrace(syncId, trigger, startedAt, stopReasonOf(null, false, err));
        if (!(err instanceof SyncVersionMismatchError)) throw err;
        versionGate!.block(err);
        return null;
      }
    });
  }

  /**
   * Sync the Photos channel until drained, and record its first completed
   * pull. See {@link MobileNode.syncPhotos}.
   */
  async function syncPhotos(syncOptions?: ChannelSyncOptions): Promise<SyncResult | null> {
    if (!photosEngine) return null;
    const { trigger = "button", ...engineOptions } = syncOptions ?? {};
    return reportingEnd(PHOTOS_APP_ID, engineOptions.signal, () =>
      whileVersionsMatch(() =>
        serializedPhotos(async () => {
          await ensureBound();
          const result = await photosEngine.sync(engineOptions);
          console.log(
            `[sync] channel=${PHOTOS_APP_ID} trigger=${trigger} rounds=${result.rounds} ` +
              `applied=${result.applied} shipped=${result.shipped} complete=${result.complete}`,
          );
          if (result.complete) photosSyncState.markPulled();
          return result;
        }),
      ),
    );
  }

  // Photos' app-specific view, which stamps each row it writes with this
  // node's clock, so the row ships like one written on the desktop.
  const photosView = createAppSpecificFactory({
    namespace: photosOnly,
    applier: photosApplier,
    fileStorage: localObjectStorage,
    clock,
    userId: () => userSegment,
  })({ subjectType: "app", subjectId: PHOTOS_APP_ID });

  const captions = createCaptionStore({
    view: photosView,
    hasCloud: photosEngine !== null,
    pulled: () => photosSyncState.pulled(),
    // A saved caption ships at once, on any network. A failure leaves it for
    // the next sync, which ships every row this node has not.
    onWrite: () => {
      void syncPhotos({ trigger: "caption" }).catch((err: unknown) => {
        console.warn(`[sync] could not ship a caption yet: ${String(err)}`);
      });
    },
  });

  const albums = createAlbumStore({
    view: photosView,
    database: databaseAdapter,
    raw: databaseAdapter.getRawDatabase(),
    clock,
    // The album's row ships at once on Photos' channel, on any network, as a
    // caption does. Its labels ride Drive's channel, so they need a sync.
    onMembers: () => sendChanges(),
    onWrite: () => {
      void syncPhotos({ trigger: "album" }).catch((err: unknown) => {
        console.warn(`[sync] could not ship an album yet: ${String(err)}`);
      });
    },
  });

  const uploadTarget = cloud ? createUploadTarget(cloud.remoteObjectStorage) : null;

  /** Counts the stops, so a start that still waits for the cloud's answer knows of one. */
  let uploadStops = 0;
  const uploads: MobileUploads | null = engine
    ? {
        async start() {
          const stops = uploadStops;
          await whileVersionsMatch(async () => {
            await ensureBound();
            // The app left the foreground, or the versions stopped matching.
            if (stops === uploadStops) engine.uploader.start();
          });
        },
        stop() {
          uploadStops += 1;
          engine.uploader.stop();
        },
        async drain(drainOptions) {
          const stats = await whileVersionsMatch(async () => {
            await ensureBound();
            return engine.uploader.drain({
              ...drainOptions,
              signal: {
                get aborted() {
                  return (drainOptions?.signal?.aborted ?? false) || !versionGate!.state().open;
                },
              },
            });
          });
          return stats ?? engine.uploader.stats();
        },
        stats: () => engine.uploader.stats(),
        onChange: (listener) => engine.uploader.onChange(listener),
        nudge: () => engine.uploader.nudge(),
        async sendNow(recordIds) {
          const sent = await whileVersionsMatch(async () => {
            // Before the records are read: binding rewrites their keys.
            await ensureBound();
            return sendFiles(await sendable(recordIds));
          });
          return sent ?? 0;
        },
      }
    : null;

  /** What the cloud needs to know of each of these records' files that may go up from here. */
  async function sendable(recordIds: readonly StarkeepId[]): Promise<UploadItem[]> {
    const labels = await databaseAdapter.getLabelsByRecordIds([...recordIds]);
    const items: UploadItem[] = [];
    for (const id of recordIds) {
      const keptHere = (labels.get(id) ?? []).some(
        (l) => l.appId === STARKEEP_LABEL_APP_ID && l.key === NO_CLOUD_LABEL_KEY && !l.deletedAt,
      );
      const record = keptHere ? null : await databaseAdapter.get(id);
      if (!record || record.deletedAt || !record.objectStorageKey) continue;
      if (!(await localObjectStorage.has(record.objectStorageKey))) continue;
      const file = {
        key: record.objectStorageKey,
        hlc: record.updatedAt,
        recordId: record.id,
        itemId: record.id,
        sizeBytes: record.sizeBytes,
        fileHash: record.contentHash || record.objectStorageKey,
        mimeType: record.mimeType ?? null,
        tier: uploadTierOf(record.parentId, record.sizeBytes),
      };
      items.push({
        file,
        expectedSha256Hex: record.contentHash || null,
        parts: uploadTarget!.usesParts(file, localObjectStorage),
      });
    }
    return items;
  }

  async function sendFiles(items: readonly UploadItem[]): Promise<number> {
    if (items.length === 0) return 0;
    const { queued, blocked, state } = engine!.uploader.stats();
    // The cloud logs the report. The uploader's own next one counts its files.
    const answers = await uploadTarget!.prepare(items, {
      sinceMs: null,
      succeeded: { fast: { count: 0, bytes: 0 }, full: { count: 0, bytes: 0 } },
      failures: [],
      failureCount: 0,
      blockedNotHeld: 0,
      queue: { fast: queued.fast.count, full: queued.full.count, blocked: blocked.count },
      state: state === "stopped" ? "paused" : state,
    });
    let sent = 0;
    for (const [i, item] of items.entries()) {
      const answer = answers[i]!;
      if (answer.status === "present") continue;
      try {
        if (answer.status !== "signed" && answer.status !== "absent") {
          throw new Error(answer.status === "refused" ? answer.reason : answer.error);
        }
        await uploadTarget!.send(item, answer, localObjectStorage);
      } catch (err) {
        console.warn(`[upload] could not send ${item.file.key} now: ${String(err)}`);
        break;
      }
      sent += 1;
    }
    return sent;
  }

  // What waits stays in the queue, and the open app starts the uploads again
  // with its next pass once the versions match.
  versionGate?.onChange((state) => {
    if (!state.open) uploads?.stop();
  });

  const sendChanges = createChangeSender({
    send: () => node.sync({ trigger: "album", downloadFiles: false }),
    timers: options.timers ?? REAL_TIMERS,
  });

  const node: MobileNode = {
    databaseAdapter,
    libraryOwner: () => boundUserId(databaseAdapter.getRawDatabase()),
    objectStorage: localObjectStorage,
    mediaAliases,
    importCursor,
    importFloor,
    videoDurationCursor,
    derivationCursor,
    fullDerivationCursor,
    motionIndex,
    engine,
    photosEngine,
    captions,
    albums,
    importGate: () =>
      importGateOf({
        imported: (mediaAliases?.listAfter(null, 1).length ?? 0) > 0,
        hasCloud: engine !== null,
        drivePulled: importGateStore.drivePulled(),
        importWithoutPull: importGateStore.importWithoutPull(),
      }),
    importWithoutPull: () => importGateStore.chooseImportWithoutPull(),
    uploads,
    userId: () => userSegment,
    residency,
    librarySettings,
    syncVersion: versionGate,
    deviceSettings: () => settings.get(),
    setCeilings(change) {
      const next = settings.update({
        standInCeilings: { ...settings.get().standInCeilings, ...change },
      });
      residency.setCeilings(ceilingsOf(next));
      // From the top, so the next scan reaches every stand-in the new ceiling
      // covers rather than only those past where the last scan stopped.
      scanCursor.set(null);
      return next;
    },
    exchange: async () =>
      engine
        ? whileVersionsMatch(() =>
            serialized(async () => {
              await ensureBound();
              const round = await engine.exchange();
              if (!round.hasMore) importGateStore.markDrivePulled();
              return afterRound(round);
            }),
          )
        : null,
    sync: async (syncOptions) => {
      if (!engine) return null;
      const { trigger = "button", signal, downloadFiles } = syncOptions ?? {};
      let ran = false;
      try {
        // Before both channels, so a held sync asks the cloud once.
        return await whileSyncMayRun(trigger, async (syncId, startedAt) => {
          ran = true;
          try {
            return await reportingEnd(DRIVE_CHANNEL, signal, () => runDrive(syncId, startedAt, syncOptions ?? {}));
          } finally {
            // Drive's channel first, because photos matter more than captions, and
            // then Photos' own. A failure on the Photos channel is logged and never
            // fails the sync: the result is Drive's.
            if (!(signal?.aborted ?? false)) {
              await syncPhotos({
                trigger,
                ...(signal ? { signal } : {}),
                ...(downloadFiles === false ? { downloadFiles: false } : {}),
              }).catch((err: unknown) => {
                console.warn(`[sync] the Photos channel's sync failed: ${String(err)}`);
              });
            }
          }
        });
      } finally {
        if (!ran) {
          channelEnded(DRIVE_CHANNEL, false, signal);
          if (photosEngine) channelEnded(PHOTOS_APP_ID, false, signal);
        }
      }
    },

    syncDrive: async (syncOptions) => {
      if (!engine) return null;
      const { trigger = "button", signal } = syncOptions ?? {};
      return reportingEnd(DRIVE_CHANNEL, signal, () =>
        whileSyncMayRun(trigger, (syncId, startedAt) => runDrive(syncId, startedAt, syncOptions ?? {})),
      );
    },

    syncPhotos,

    notices: cloud?.notices ?? null,

    onChannelEnd(listener) {
      channelEndListeners.add(listener);
      return () => channelEndListeners.delete(listener);
    },

    owesChange: (channel) => channel === DRIVE_CHANNEL && standInsMade > standInsCarried,

    sendChanges,

    syncTrace: (limit) => {
      try {
        return syncTrace.recent(limit);
      } catch (err) {
        console.warn(`[sync] could not read the sync trace: ${String(err)}`);
        return [];
      }
    },

    async acquireQueued(acquireOptions) {
      // No cloud means nobody to fetch from.
      if (!engine) return null;
      // Serialized behind the same lock as a round: both drive the one engine.
      return whileVersionsMatch(() =>
        serialized(async () => {
          await ensureBound();
          return runAcquisition({
            engine,
            manager: residency,
            databaseAdapter,
            // One round's worth of bytes per tick, for the reason
            // `MOBILE_MAX_BYTES` gives: the OS decides when the app stops, and a
            // unit that takes a minute is a unit that gets abandoned partway,
            // over and over.
            maxBytes: acquireOptions?.maxBytes ?? MOBILE_MAX_BYTES,
          });
        }),
      );
    },

    async scanForAcquirable(scanOptions) {
      // Not serialized behind the engine lock: it writes no sync state and
      // transfers nothing. It writes deferred rows, and `index.defer` is
      // structurally unable to disturb a row a concurrent round is landing.
      const cursor = scanCursor.get();
      if (cursor === null) {
        // A new sweep starts by reconciling the index against the disk, so
        // bytes that went away behind its back read as missing and are queued.
        try {
          await residency.reconcile();
        } catch (err) {
          console.warn(`[starkeep:residency] could not reconcile: ${String(err)}`);
        }
      }
      const result = await scanForAcquirable({
        databaseAdapter,
        consider: (candidate) => residency.considerForAcquisition(candidate),
        cursor,
        maxRecords: scanOptions?.maxRecords ?? MOBILE_SCAN_RECORDS,
      });
      // Written after the page rather than before it, so a process killed
      // mid-page repeats that page rather than skipping it. Repeating is free —
      // the scan is idempotent and its only output is deferred rows.
      scanCursor.set(result.nextCursor);
      return { queued: result.queued, complete: result.nextCursor === null };
    },

    verify: async () =>
      engine
        ? whileVersionsMatch(() =>
            serialized(async () => {
              await ensureBound();
              return engine.verify();
            }),
          )
        : null,
    // Deliberately *not* serialized behind the engine lock. It writes no sync
    // state, and making someone wait for a multi-minute drain before their
    // photo appears would defeat the point of an on-demand fetch. The transfer
    // layer already handles the overlap: a fetch for a key the round is moving
    // joins that transfer rather than racing it.
    async fetchBlob(record) {
      if (!engine || !record.objectStorageKey) return false;
      // The gate's last answer, without asking for a new one: somebody waits
      // for this photo, and a download changes nothing in the cloud. A cloud on
      // another sync version refuses the file, or holds it under another key.
      if (!versionGate!.state().open) return false;
      await ensureBound();
      const manifest = {
        fileHash: record.contentHash || record.objectStorageKey,
        objectStorageKey: record.objectStorageKey,
        sizeBytes: record.sizeBytes,
        ...(record.mimeType ? { mimeType: record.mimeType } : {}),
      };
      // The real candidate rather than one derived from the manifest, so the
      // index records the file under the group it actually belongs to.
      return downloads.wanted(manifest.objectStorageKey, () => engine.fetchBlob(manifest, candidateOf(record)));
    },

    async noteDerived(record) {
      if (engine) standInsMade += 1;
      await residency.noteArrival(candidateOf(record));
      // A new stand-in is the fast tier's whole business.
      engine?.uploader.nudge();
    },

    async freeUpSpace(request) {
      const probes: ReplicaProbe[] = options.cloud
        ? [{ nodeId: "cloud", storage: options.cloud.remoteObjectStorage }]
        : [];
      return residency.freeUpSpace({ ...request, probes });
    },

    storageReport() {
      const groups = residency.usageByGroup();
      return {
        groups,
        heldBytes: Object.values(groups).reduce((sum, bytes) => sum + bytes, 0),
      };
    },

    async close() {
      // Also ends a start that still waits for the cloud's answer.
      uploads?.stop();
      await databaseAdapter.close();
      await localObjectStorage.close();
    },
  };
  return node;
}
