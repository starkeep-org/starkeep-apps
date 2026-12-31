/**
 * A whole phone in Node: the real node over a real SQLite file, a camera roll
 * of made-up photos, and a cloud that is an in-process peer.
 *
 * The database is a file, not `:memory:`, because the tests that use this
 * close Photos, stop an upgrade in the middle, or copy the database, and each
 * of those needs something on disk to come back to.
 */
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createHLCClock, SYNC_PROTOCOL_VERSION, type DataRecord } from "@starkeep/protocol-primitives";
import { MockDatabaseAdapter, MockObjectStorageAdapter } from "@starkeep/storage-adapter";
import {
  initializeLocalSchema,
  registerAppSyncableNamespace,
  SqliteAppSyncableApplier,
  SqliteAppSyncableNamespaceStore,
  type AppSyncableDeclaration,
} from "@starkeep/storage-sqlite";
import { createInProcessSyncTransport, SyncVersionMismatchError } from "@starkeep/sync-engine";
import { photosSyncableSchema } from "@starkeep/photos-info";
import { createMobileNode, type MobileNode, type MobileNodeOptions } from "../../src/node";
import { createOpSqliteDriver, type OpSqliteModule } from "../../src/db/op-sqlite-driver";
import {
  ExpoObjectStorageAdapter,
  type ExpoDirectory,
  type ExpoFile,
  type ExpoFileSystem,
} from "../../src/storage/expo-object-storage";
import { importDeviceMedia } from "../../src/media/import";
import { deriveForRecord, deriveRenditions } from "../../src/photos/derive-ladder";
import type { AssetMetadataLike, MediaQuery } from "../../src/media/device-library";
import { cloudHealth, type HealthAnswer } from "./cloud-health";
import { fakeExpoFs } from "./fake-expo-fs";

/** The user the cloud knows this phone's member as. */
export const PHONE_USER = "8f1c2d3e-0000-4000-8000-0000000000aa";
export const PHONE_NODE_ID = "phone-a";

/**
 * op-sqlite over files: `executeSync` runs the first statement of its string
 * on the caller's thread, outside any transaction, as the native module does.
 */
export const fileOpSqlite: OpSqliteModule = {
  open({ name, location }) {
    const db = new DatabaseSync(location ? join(location, name) : name);
    return {
      executeSync(query: string, params?: unknown[]) {
        const stmt = db.prepare(query);
        if (stmt.columns().length > 0) {
          return { rows: stmt.all(...((params ?? []) as never[])) as unknown[] };
        }
        stmt.run(...((params ?? []) as never[]));
        return { rows: [] };
      },
      close() {
        db.close();
      },
    };
  },
};

/**
 * {@link fileOpSqlite} on a phone that stops at the first statement matching
 * `statement`: the statement and everything after it never run, and SQLite
 * finds the file as the stop left it.
 */
export function stoppingAt(statement: Pick<RegExp, "test">): OpSqliteModule {
  return {
    open(options) {
      const connection = fileOpSqlite.open(options);
      let stopped = false;
      return {
        executeSync(query, params) {
          stopped ||= statement.test(query);
          if (stopped) throw new Error("the phone stopped");
          return connection.executeSync(query, params);
        },
        close: () => connection.close(),
      };
    },
  };
}

/** {@link fileOpSqlite} on a phone that stops after `count` statements that write. */
export function stoppingAfter(count: number): OpSqliteModule {
  let left = count;
  return stoppingAt({ test: (statement) => !/^\s*(select|pragma)\b/i.test(statement) && left-- <= 0 });
}

/** {@link fileOpSqlite} on a phone with no room for the database to grow. */
export const noRoomToGrow: OpSqliteModule = {
  open(options) {
    const connection = fileOpSqlite.open(options);
    const [{ page_count: pages }] = connection.executeSync("PRAGMA page_count").rows as [{ page_count: number }];
    connection.executeSync(`PRAGMA max_page_count = ${pages}`);
    return connection;
  },
};

/** A folder for one phone's database. `uri` is what `expo-file-system` names it. */
export function phoneFolder() {
  const root = mkdtempSync(join(tmpdir(), "photos-mobile-"));
  const path = join(root, "starkeep", "local.sqlite");
  mkdirSync(dirname(path));
  return { path, uri: `file://${path}`, remove: () => rmSync(root, { recursive: true, force: true }) };
}

/**
 * The part of `expo-file-system` that handles the database's own files, over
 * the disk that {@link fileOpSqlite} writes to.
 */
export const diskExpoFs = {
  file(uri: string) {
    const path = uri.replace(/^file:\/\//, "");
    return {
      uri,
      get exists() {
        return existsSync(path);
      },
      get size() {
        return existsSync(path) ? statSync(path).size : null;
      },
      delete: () => rmSync(path),
      moveSync: (to: ExpoFile) => renameSync(path, to.uri.replace(/^file:\/\//, "")),
    } as ExpoFile;
  },
  directory(uri: string) {
    const path = uri.replace(/^file:\/\//, "");
    return {
      uri,
      exists: existsSync(path),
      list: () => readdirSync(path).map((name) => diskExpoFs.file(`${uri}/${name}`)),
    } as unknown as ExpoDirectory;
  },
} satisfies ExpoFileSystem;

/** The one photo that holds a clip: a JPEG with a video behind it, as a Pixel writes it. */
export const MOTION_PHOTO = 9;
const CLIP_BYTES = 256;

function motionPhotoBytes(): Uint8Array {
  const text = new TextEncoder();
  const xmp = text.encode(
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF GCamera:MicroVideo="1" GCamera:MicroVideoOffset="${CLIP_BYTES}"/></x:xmpmeta>`,
  );
  const clip = new Uint8Array(CLIP_BYTES);
  clip.set([0, 0, 0, 24, ...text.encode("ftypmp42")]);
  return new Uint8Array([0xff, 0xd8, ...xmp, ...new Uint8Array(64), ...clip]);
}

const photoUri = (n: number) => `content://media/external/images/media/${n}`;
export const photoBytes = (n: number) =>
  n === MOTION_PHOTO
    ? motionPhotoBytes()
    : new Uint8Array(Array.from({ length: 4096 + n }, (_, i) => (i * 7 + n) % 256));
export const photoHash = (n: number) => createHash("sha256").update(photoBytes(n)).digest("hex");
const photoTime = (n: number) => Date.UTC(2026, 10, 1) + n * 60_000;

/** The phone's files and camera roll. They outlive the node, as they do on a phone. */
export function cameraRoll(photos: readonly number[]) {
  const harness = fakeExpoFs();
  const rows: AssetMetadataLike[] = [];
  const take = (n: number) => {
    const file = harness.fs.file(photoUri(n));
    file.create({ intermediates: true, overwrite: true });
    file.write(photoBytes(n));
    rows.push({
      id: photoUri(n),
      filename: `IMG_${String(n).padStart(4, "0")}.jpg`,
      mediaType: "image",
      width: 4032,
      height: 3024,
      duration: null,
      creationTime: photoTime(n),
      modificationTime: photoTime(n),
    });
  };
  photos.forEach(take);
  const query = (): MediaQuery => ({
    orderBy: () => query(),
    limit: () => query(),
    gte: () => query(),
    within: () => query(),
    exeForMetadata: async () => rows,
  });
  return {
    ...harness,
    take,
    media: {
      getPermissions: async () => ({ granted: true, canAskAgain: true }),
      requestPermissions: async () => ({ granted: true, canAskAgain: true }),
      newQuery: query,
      uriFor: async (id: string) => id,
    },
  };
}
export type CameraRoll = ReturnType<typeof cameraRoll>;

/** The member's cloud: Drive's channel and Photos' own, each an in-process peer. */
export function fakeCloud() {
  const database = new MockDatabaseAdapter();
  const storage = new MockObjectStorageAdapter();
  const clock = createHLCClock({ nodeId: "cloud" });
  const photosDb = new DatabaseSync(":memory:");
  initializeLocalSchema(photosDb);
  registerAppSyncableNamespace(photosDb, "photos", photosSyncableSchema as AppSyncableDeclaration);
  const namespaces = new SqliteAppSyncableNamespaceStore(photosDb);
  const transport = () => createInProcessSyncTransport({ databaseAdapter: database, clock, objectStorage: storage });
  const photosTransport = () =>
    createInProcessSyncTransport({
      databaseAdapter: new MockDatabaseAdapter(),
      clock,
      objectStorage: storage,
      syncCommonRecords: false,
      appSyncableSource: { namespaces, applier: new SqliteAppSyncableApplier(photosDb, namespaces) },
    });
  /** What the cloud does now. A test changes it while a node runs. */
  const state = {
    health: { version: SYNC_PROTOCOL_VERSION } as HealthAnswer,
    /** The cloud's update is running: every route but `/health` answers 503. */
    upgrading: false,
    /** Requests that reached a sync route, refused ones included. */
    requests: 0,
  };
  /** Refuse a sync route's request as the cloud does. */
  const arrive = (phoneVersion: number) => {
    state.requests += 1;
    if (state.upgrading) throw new Error("failed: 503 Service Unavailable");
    if (phoneVersion !== state.health.version) throw new SyncVersionMismatchError(phoneVersion, state.health.version);
  };
  /** `target`, with {@link arrive} in front of every method. */
  const behindCloud = <T extends object>(target: T, phoneVersion: number): T =>
    new Proxy(target, {
      get(object, key) {
        const value: unknown = Reflect.get(object, key, object);
        if (typeof value !== "function") return value;
        return async (...args: unknown[]) => {
          arrive(phoneVersion);
          return (value as (...a: unknown[]) => unknown).apply(object, args);
        };
      },
    });
  return {
    database,
    storage,
    state,
    /**
     * The cloud as a node's options take it. `version` is the node's own sync
     * version, the platform's unless the test stands in for a later release.
     */
    connect(version: number = SYNC_PROTOCOL_VERSION): NonNullable<MobileNodeOptions["cloud"]> {
      const remoteObjectStorage = behindCloud(storage, version);
      return {
        transport: behindCloud(transport(), version),
        remoteObjectStorage,
        health: cloudHealth(state.health, version),
        readSyncUser: async () => ({ userId: PHONE_USER }),
        readDeploymentSettings: async () => null,
        photos: { transport: behindCloud(photosTransport(), version), remoteObjectStorage },
      };
    },
    /** Whether the cloud holds photo `n`: its record, and its bytes under the record's key. */
    async holds(n: number): Promise<boolean> {
      const { records } = await database.query({ limit: 1000 });
      const record = records.find((r) => r.contentHash === photoHash(n) && r.deletedAt === null);
      return record !== undefined && (await storage.has(record.objectStorageKey!));
    },
  };
}
export type FakeCloud = ReturnType<typeof fakeCloud>;

/** Open Photos' node on `databasePath`, as `bringUpNode` does. */
export function openPhone(options: {
  readonly databasePath: string;
  readonly roll: CameraRoll;
  readonly cloud?: MobileNodeOptions["cloud"];
  readonly more?: Partial<MobileNodeOptions>;
}): Promise<MobileNode> {
  return createMobileNode({
    nodeId: PHONE_NODE_ID,
    databasePath: options.databasePath,
    sqliteDriver: createOpSqliteDriver(fileOpSqlite),
    localObjectStorage: new ExpoObjectStorageAdapter({ fs: options.roll.fs, basePath: "/docs/objects" }),
    deviceMedia: { fs: options.roll.fs },
    ...(options.cloud ? { cloud: options.cloud } : {}),
    ...options.more,
  });
}

const sha256 = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** What the phone makes previews with, except that their bytes are made up. */
const previewDeps = (node: MobileNode, nodeId: string) => ({
  aliases: node.mediaAliases!,
  database: node.databaseAdapter,
  objectStorage: node.objectStorage,
  clock: createHLCClock({ nodeId }),
  hash: sha256,
  userId: () => node.userId(),
  noteDerived: (record: DataRecord) => node.noteDerived(record),
  encode: async (uri: string) => ({
    encode: async (longEdge: number) => ({
      bytes: new TextEncoder().encode(`${uri}@${longEdge}`),
      width: longEdge,
      height: Math.round((longEdge * 3) / 4),
    }),
    release: () => undefined,
  }),
});

/** Make the previews that the phone makes while Photos is closed. */
export function makePreviews(node: MobileNode, nodeId = PHONE_NODE_ID) {
  return deriveRenditions({ ...previewDeps(node, nodeId), cursor: node.derivationCursor! }, {});
}

/** Make the small previews that one photo lacks, as the phone does for a photo on screen. */
export function makePreviewsOf(node: MobileNode, photo: DataRecord, nodeId = PHONE_NODE_ID) {
  return deriveForRecord(previewDeps(node, nodeId), photo);
}

/** Take in what the camera roll holds and the library does not. */
export function importRoll(node: MobileNode, roll: CameraRoll, nodeId = PHONE_NODE_ID) {
  return importDeviceMedia(
    {
      media: roll.media,
      aliases: node.mediaAliases!,
      database: node.databaseAdapter,
      clock: createHLCClock({ nodeId }),
      fs: roll.fs,
      motionIndex: node.motionIndex!,
      hash: sha256,
      userId: () => node.userId(),
      yieldToUi: () => Promise.resolve(),
    },
    { limit: 100 },
  );
}

/** The photos the library shows, as content hashes, in a fixed order. */
export async function shownPhotos(node: MobileNode): Promise<string[]> {
  const { records } = await node.databaseAdapter.query({ limit: 1000 });
  return records.filter((r) => r.deletedAt === null && r.parentId === null).map((r) => r.contentHash!).sort();
}
export const photoHashes = (ns: readonly number[]) => ns.map(photoHash).sort();

/**
 * The member's computer, after it syncs: another node on the same cloud with
 * its own database and files. Answers the photos whose file it can open.
 */
export async function photosOnComputer(cloud: FakeCloud): Promise<string[]> {
  const folder = phoneFolder();
  const files = fakeExpoFs();
  const computer = await createMobileNode({
    nodeId: "computer",
    databasePath: folder.path,
    sqliteDriver: createOpSqliteDriver(fileOpSqlite),
    localObjectStorage: new ExpoObjectStorageAdapter({ fs: files.fs, basePath: "/docs/objects" }),
    cloud: cloud.connect(cloud.state.health.version),
  });
  try {
    await computer.sync();
    const { records } = await computer.databaseAdapter.query({ limit: 1000 });
    const held: string[] = [];
    for (const r of records) {
      // An original waits in the cloud until somebody opens it.
      if (r.deletedAt === null && (await computer.fetchBlob(r))) held.push(r.contentHash!);
    }
    return held.sort();
  } finally {
    await computer.close();
    folder.remove();
  }
}

/** The photos in `library-storage-sqlite-0.10.2.sql`, by what the cloud had of them. */
export const FIXTURE_PHOTOS = { synced: [1, 2, 3], fileWaiting: 4, neverSynced: 5, all: [1, 2, 3, 4, 5] } as const;

/** Give the cloud what `library-storage-sqlite-0.10.2.sql` says it holds already. */
export async function seedFixtureCloud(cloud: FakeCloud, phone: MobileNode): Promise<void> {
  const { records } = await phone.databaseAdapter.query({ limit: 1000 });
  for (const n of [...FIXTURE_PHOTOS.synced, FIXTURE_PHOTOS.fileWaiting]) {
    const record = records.find((r) => r.contentHash === photoHash(n))!;
    await cloud.database.put(record);
    if (n !== FIXTURE_PHOTOS.fileWaiting) await cloud.storage.put(record.objectStorageKey!, photoBytes(n));
  }
}

/** The photos in `library-release-1.sql`: in the camera roll, and one from the member's computer. */
export const RELEASE_1_PHOTOS = { roll: [1, 2, 3, 4, 5, MOTION_PHOTO], fromComputer: 8, all: [1, 2, 3, 4, 5, 8, MOTION_PHOTO] } as const;
/** The photos in `library-release-1-local.sql`. */
export const UNSIGNED_PHOTOS = [1, 2, MOTION_PHOTO] as const;

interface FixtureFiles {
  /** The phone's stored files by key, in base64. */
  readonly files: Record<string, string>;
  /** The phone's list of unfinished uploads. */
  readonly multipartUploads?: Record<string, unknown>;
  /** The records, and the records' files, that had reached the cloud. */
  readonly cloud?: { readonly records: string[]; readonly files: string[] };
}
type Release1Fixture = "library-release-1" | "library-release-1-local";

const fixturePath = (name: string) => join(import.meta.dirname, "..", "fixtures", name);
export const fixtureFiles = (fixture: Release1Fixture): FixtureFiles =>
  JSON.parse(readFileSync(fixturePath(`${fixture}.json`), "utf8")) as FixtureFiles;

/** Lay down a library that release 1 wrote: its database, and its files among the phone's. */
export function layDownRelease1(path: string, roll: CameraRoll, fixture: Release1Fixture = "library-release-1"): void {
  layDownLibrary(path, fixture);
  for (const [key, bytes] of Object.entries(fixtureFiles(fixture).files)) {
    roll.files.set(`/docs/objects/${key}`, new Uint8Array(Buffer.from(bytes, "base64")));
  }
}

/** Give the cloud what `library-release-1.json` says it holds, under the keys that its own upgrade gives. */
export async function seedRelease1Cloud(cloud: FakeCloud, phone: MobileNode): Promise<void> {
  const held = fixtureFiles("library-release-1").cloud!;
  const { records } = await phone.databaseAdapter.query({ limit: 1000 });
  for (const record of records.filter((r) => held.records.includes(r.id))) {
    await cloud.database.put(record);
    if (!held.files.includes(record.id)) continue;
    const file = await phone.objectStorage.get(record.objectStorageKey!);
    await cloud.storage.put(record.objectStorageKey!, file!.data);
  }
}

/** Write one of `__tests__/fixtures/` to `path`, as the phone's database from before an update. */
export function layDownLibrary(
  path: string,
  fixture: "library-storage-sqlite-0.10.2" | "empty-storage-sqlite-0.5.0" | Release1Fixture,
): void {
  const db = new DatabaseSync(path);
  db.exec(readFileSync(fixturePath(`${fixture}.sql`), "utf8"));
  db.close();
}
