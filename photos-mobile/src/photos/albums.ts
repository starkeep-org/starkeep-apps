/**
 * Photos' albums on this phone.
 *
 * An album is two things, as on every node: a row in Photos' private `albums`
 * table, and a `photos/album=<albumId>` label on each member's original. The
 * phone writes both into its own database, and sync carries them like any
 * other change: the row on Photos' channel, the labels on Drive's. Albums
 * therefore work with no network and with no sign-in (PHOTOS-MOB-106).
 *
 * The rules come from `@starkeep/photos-albums`, the package web Photos uses,
 * so an album made here is the album web Photos would make.
 *
 * ## Writes the cloud would refuse
 *
 * The cloud checks every label a phone pushes, and refuses the whole push
 * when one fails. A refused push stalls the phone's sync for everything, so
 * this store never writes a label the cloud would refuse:
 *
 * - the label's `recordType` is the record's own type;
 * - only a live original, never a stand-in or a derived record, gets one;
 * - no photo joins more than {@link ALBUMS_PER_PHOTO_MAX} albums.
 */

import {
  deserializeHLC,
  typeCategory,
  type DataRecord,
  type HLCClock,
  type StarkeepId,
} from "@starkeep/protocol-primitives";
import type { DatabaseAdapter, RawDatabase } from "@starkeep/storage-adapter";
import type { AppSpecificOperations } from "@starkeep/shared-space-api";
import { appSyncableTableName } from "@starkeep/storage-sqlite";
import {
  ALBUM_LABEL_KEY,
  ALBUMS_PER_PHOTO_MAX,
  ALBUMS_TABLE,
  albumsFromRows,
  coverOf,
  isAlbumId,
  isDeletedAlbumRow,
  newAlbumId,
  normalizeAlbumTitle,
  PHOTOS_APP_ID,
  type Album,
  type AlbumRow,
} from "@starkeep/photos-albums";
import { LIBRARY_ORDER, ORIGINALS_ONLY } from "../library";
import { DummyDriver, Kysely, SqliteAdapter, SqliteIntrospector, SqliteQueryCompiler } from "kysely";

export { ALBUMS_PER_PHOTO_MAX };

/** An album as the Albums tab and the album picker show it. */
export interface AlbumSummary extends Album {
  /** How many live originals belong to it. */
  readonly memberCount: number;
  /** The record its cover shows, or null for an empty album. */
  readonly cover: DataRecord | null;
  /**
   * When the album last changed: its row, or a photo joining or leaving.
   * Milliseconds since the epoch. "Last modified" sorts by this.
   */
  readonly lastModifiedMs: number;
}

/** What adding photos to an album did. */
export interface AddOutcome {
  /** Records that joined the album, or were already in it. */
  readonly inAlbum: readonly StarkeepId[];
  /** Records left out because they already belong to the most albums a photo may join. */
  readonly atCap: readonly DataRecord[];
}

export interface AlbumStore {
  /** Every live album, with its size, its cover and when it last changed. */
  list(): Promise<AlbumSummary[]>;
  /** One live album, or null. */
  get(albumId: string): Promise<AlbumSummary | null>;
  /** An album's live originals, newest first, as the library orders them. */
  members(albumId: string): Promise<DataRecord[]>;
  /** Make an album. Throws for an unusable title. */
  create(title: string): Promise<Album>;
  /** Rename an album. Throws for an unusable title. */
  rename(albumId: string, title: string): Promise<void>;
  /** Choose an album's cover, or clear the choice. */
  setCover(albumId: string, recordId: string | null): Promise<void>;
  /** Add records to an album. A record already in it stays once. */
  add(albumId: string, recordIds: readonly string[]): Promise<AddOutcome>;
  /** Take records out of an album. The photos stay in the library. */
  remove(albumId: string, recordIds: readonly string[]): Promise<void>;
  /**
   * Delete an album: every member leaves it first, then its row is marked
   * deleted. The photos stay in the library.
   */
  delete(albumId: string): Promise<void>;
  /** The albums a record belongs to. */
  albumsOf(recordId: string): Promise<string[]>;
}

/** Thrown for a title that is empty or longer than the limit. */
export class AlbumTitleError extends Error {
  constructor() {
    super("An album's title must be 1 to 200 characters.");
    this.name = "AlbumTitleError";
  }
}

type DB = Record<string, Record<string, unknown>>;
const qb = new Kysely<DB>({
  dialect: {
    createAdapter: () => new SqliteAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (db) => new SqliteIntrospector(db),
    createQueryCompiler: () => new SqliteQueryCompiler(),
  },
});

/** A label read's page size. */
const LABEL_PAGE = 500;

/** A member read's page size. */
const MEMBER_PAGE = 500;

export function createAlbumStore(options: {
  /**
   * Photos' app-specific view, which stamps and ships each row it writes, or
   * null when the node has no Photos namespace. Writes then throw.
   */
  readonly view: AppSpecificOperations | null;
  readonly database: DatabaseAdapter;
  readonly raw: RawDatabase;
  readonly clock: HLCClock;
  readonly now?: () => number;
  /** An album's row changed and should ship. */
  readonly onWrite?: () => void;
  /** Photos joined or left an album, so their labels should ship. */
  readonly onMembers?: () => void;
}): AlbumStore {
  const { view, database, clock } = options;
  const now = options.now ?? Date.now;

  // The table as the applier stores it, read directly for `updated_at`, which
  // the app-specific query does not return and "Last modified" needs.
  const table = appSyncableTableName(PHOTOS_APP_ID, ALBUMS_TABLE);
  const readRows = options.raw.prepare(
    qb
      .selectFrom(table)
      .select(["album_id", "title", "cover_record_id", "created_at_ms", "deleted", "updated_at"])
      .where("deleted_at", "is", null)
      .compile().sql,
  );

  function rows(): Array<AlbumRow & { updated_at?: unknown }> {
    return readRows.all() as Array<AlbumRow & { updated_at?: unknown }>;
  }

  /**
   * Write an album's whole row: the change over the row as stored. The
   * phone's applier writes every column of a row, and the table's NOT NULL
   * columns refuse a partial one, so the columns a change leaves alone are
   * carried over.
   */
  async function writeRow(change: { album_id: string } & Record<string, unknown>): Promise<void> {
    if (view === null) throw new Error("Albums are not set up on this phone.");
    const current = rows().find((r) => r.album_id === change.album_id);
    const merged = {
      title: current?.title ?? null,
      cover_record_id: current?.cover_record_id ?? null,
      created_at_ms: current?.created_at_ms ?? now(),
      deleted: current ? isDeletedAlbumRow(current) : false,
      ...change,
    };
    await view.insertRow(ALBUMS_TABLE, merged);
  }

  /** Every live label of one album, paged to the end. */
  async function albumLabels(albumId: string) {
    const out = [];
    let cursor: string | undefined;
    do {
      const page = await database.findByLabel({
        appId: PHOTOS_APP_ID,
        key: ALBUM_LABEL_KEY,
        value: albumId,
        limit: LABEL_PAGE,
        ...(cursor ? { cursor } : {}),
      });
      out.push(...page.labels.filter((label) => label.deletedAt === null));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return out;
  }

  /**
   * The live originals among `ids`, in the library's order. The library's own
   * query, so an album lists its photos exactly as the grid does.
   */
  async function liveOriginals(ids: readonly string[]): Promise<DataRecord[]> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const out: DataRecord[] = [];
    let cursor: string | undefined;
    do {
      const page = await database.query({
        sort: LIBRARY_ORDER,
        limit: MEMBER_PAGE,
        ...(cursor ? { cursor } : {}),
        ...ORIGINALS_ONLY,
        filters: [
          ...ORIGINALS_ONLY.filters,
          { field: "parentId", operator: "isNull" },
          { field: "id", operator: "in", value: unique },
        ],
      });
      out.push(...page.records.filter(isLiveOriginal));
      cursor = page.hasMore && page.nextCursor ? page.nextCursor : undefined;
    } while (cursor);
    return out;
  }

  async function summarize(album: Album, updatedAt: unknown): Promise<AlbumSummary> {
    const labels = await albumLabels(album.id);
    const members = await liveOriginals(labels.map((label) => label.recordId));
    const memberIds = new Set(members.map((m) => m.id));
    const lastLabelMs = Math.max(
      0,
      ...labels.filter((label) => memberIds.has(label.recordId)).map((label) => label.updatedAt.wallTime),
    );
    return {
      ...album,
      memberCount: members.length,
      cover: coverOf(album, members),
      lastModifiedMs: Math.max(album.createdAtMs, rowUpdatedMs(updatedAt), lastLabelMs),
    };
  }

  async function liveAlbum(albumId: string): Promise<{ album: Album; updatedAt: unknown } | null> {
    if (!isAlbumId(albumId)) return null;
    const row = rows().find((r) => r.album_id === albumId);
    if (!row || isDeletedAlbumRow(row)) return null;
    const [album] = albumsFromRows([row]);
    return album ? { album, updatedAt: row.updated_at } : null;
  }

  async function requireAlbum(albumId: string): Promise<Album> {
    const found = await liveAlbum(albumId);
    if (!found) throw new Error("No such album");
    return found.album;
  }

  function changed(): void {
    options.onWrite?.();
  }

  function membersChanged(): void {
    options.onMembers?.();
  }

  return {
    async list() {
      const all = rows();
      const updatedById = new Map(all.map((r) => [r.album_id, r.updated_at]));
      return Promise.all(albumsFromRows(all).map((album) => summarize(album, updatedById.get(album.id))));
    },

    async get(albumId) {
      const found = await liveAlbum(albumId);
      return found ? summarize(found.album, found.updatedAt) : null;
    },

    async members(albumId) {
      if (!isAlbumId(albumId)) return [];
      return liveOriginals((await albumLabels(albumId)).map((label) => label.recordId));
    },

    async create(title) {
      const normalized = normalizeAlbumTitle(title);
      if (normalized === null) throw new AlbumTitleError();
      const album: Album = { id: newAlbumId(), title: normalized, coverRecordId: null, createdAtMs: now() };
      await writeRow({
        album_id: album.id,
        title: album.title,
        cover_record_id: null,
        created_at_ms: album.createdAtMs,
        deleted: false,
      });
      changed();
      return album;
    },

    async rename(albumId, title) {
      await requireAlbum(albumId);
      const normalized = normalizeAlbumTitle(title);
      if (normalized === null) throw new AlbumTitleError();
      await writeRow({ album_id: albumId, title: normalized });
      changed();
    },

    async setCover(albumId, recordId) {
      await requireAlbum(albumId);
      await writeRow({ album_id: albumId, cover_record_id: recordId });
      changed();
    },

    async add(albumId, recordIds) {
      await requireAlbum(albumId);
      const records = await liveOriginals([...new Set(recordIds)]);
      const existing = await database.getLabelsByRecordIds(records.map((r) => r.id));
      const inAlbum: StarkeepId[] = [];
      const atCap: DataRecord[] = [];
      const upserts = [];
      for (const record of records) {
        const albums = new Set(
          (existing.get(record.id) ?? [])
            .filter((label) => label.appId === PHOTOS_APP_ID && label.key === ALBUM_LABEL_KEY)
            .map((label) => label.value),
        );
        if (albums.has(albumId)) {
          inAlbum.push(record.id);
          continue;
        }
        if (albums.size >= ALBUMS_PER_PHOTO_MAX) {
          atCap.push(record);
          continue;
        }
        inAlbum.push(record.id);
        upserts.push({
          recordId: record.id,
          appId: PHOTOS_APP_ID,
          key: ALBUM_LABEL_KEY,
          value: albumId,
          // The cloud refuses a push whole for one label whose type is not
          // its record's, so the type comes from the record itself.
          recordType: record.type,
          hlc: clock.now(),
        });
      }
      if (upserts.length > 0) {
        await database.upsertLabels(upserts);
        membersChanged();
      }
      return { inAlbum, atCap };
    },

    async remove(albumId, recordIds) {
      if (!isAlbumId(albumId) || recordIds.length === 0) return;
      await database.retractLabels(
        [...new Set(recordIds)].map((recordId) => ({
          recordId: recordId as StarkeepId,
          appId: PHOTOS_APP_ID,
          key: ALBUM_LABEL_KEY,
          value: albumId,
          hlc: clock.now(),
        })),
      );
      membersChanged();
    },

    async delete(albumId) {
      await requireAlbum(albumId);
      // Members first, so a failure part way leaves an album the person can
      // still see and delete again. Web Photos writes the row first, because a
      // request of its own can fail between the two. Here both writes go to the
      // phone's own database, one right after the other.
      const labels = await albumLabels(albumId);
      if (labels.length > 0) {
        await database.retractLabels(
          labels.map((label) => ({
            recordId: label.recordId,
            appId: PHOTOS_APP_ID,
            key: ALBUM_LABEL_KEY,
            value: albumId,
            hlc: clock.now(),
          })),
        );
        membersChanged();
      }
      await writeRow({ album_id: albumId, deleted: true });
      changed();
    },

    async albumsOf(recordId) {
      const labels = (await database.getLabelsByRecordIds([recordId as StarkeepId])).get(recordId as StarkeepId) ?? [];
      return labels
        .filter((label) => label.appId === PHOTOS_APP_ID && label.key === ALBUM_LABEL_KEY && isAlbumId(label.value))
        .map((label) => label.value);
    },
  };
}

/** A record an album may hold: live, parentless, a photo or a video, and no stand-in. */
function isLiveOriginal(record: DataRecord): boolean {
  if (record.deletedAt || record.parentId || record.standInRole) return false;
  const category = typeCategory(record.type);
  return category === "image" || category === "video";
}

/** A row's `updated_at`, a serialized HLC, as milliseconds. Zero when unreadable. */
function rowUpdatedMs(value: unknown): number {
  if (typeof value !== "string" || value.length === 0) return 0;
  try {
    return deserializeHLC(value).wallTime;
  } catch {
    return 0;
  }
}
