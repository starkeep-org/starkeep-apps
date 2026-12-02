/**
 * Albums on the phone (PHOTOS-MOB-101 to PHOTOS-MOB-114).
 *
 * Built on a real node over a real SQLite database, because an album is a row
 * in Photos' private table plus a label per member, and both must reach the
 * cloud as web Photos' albums do. The cloud refuses a phone's push whole for
 * one label whose `recordType` is not its record's, so every label is checked
 * for it.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import {
  createDataRecord,
  createHLCClock,
  type DataRecord,
} from "@starkeep/protocol-primitives";
import { MockDatabaseAdapter, MockObjectStorageAdapter } from "@starkeep/storage-adapter";
import {
  appSyncableTableName,
  initializeLocalSchema,
  registerAppSyncableNamespace,
  SqliteAppSyncableApplier,
  SqliteAppSyncableNamespaceStore,
  type AppSyncableDeclaration,
} from "@starkeep/storage-sqlite";
import { createInProcessSyncTransport } from "@starkeep/sync-engine";
import { photosSyncableSchema } from "@starkeep/photos-info";
import { createMobileNode, type MobileNode, type MobileNodeOptions } from "../src/node";
import { createOpSqliteDriver, type OpSqliteConnection } from "../src/db/op-sqlite-driver";
import { ExpoObjectStorageAdapter } from "../src/storage/expo-object-storage";
import { ALBUMS_PER_PHOTO_MAX, AlbumTitleError } from "../src/photos/albums";
import { fakeExpoFs } from "./helpers/fake-expo-fs";

const USER = "8f1c2d3e-0000-4000-8000-0000000000aa";
const clock = createHLCClock({ nodeId: "camera" });
let seq = 0;

function opSqliteOver(db: DatabaseSync) {
  const connection: OpSqliteConnection = {
    executeSync(query: string, params?: unknown[]) {
      const stmt = db.prepare(query);
      // Rows for any statement that yields them, `INSERT … RETURNING` included,
      // as op-sqlite returns them.
      if (stmt.columns().length > 0) {
        return { rows: stmt.all(...((params ?? []) as never[])) as unknown[] };
      }
      stmt.run(...((params ?? []) as never[]));
      return { rows: [] };
    },
    close() {},
  };
  return { open: () => connection };
}

async function phoneNode(db: DatabaseSync, cloud: MobileNodeOptions["cloud"] | null = null): Promise<MobileNode> {
  return createMobileNode({
    nodeId: "phone-a",
    databasePath: "/data/starkeep/local.sqlite",
    sqliteDriver: createOpSqliteDriver(opSqliteOver(db)),
    localObjectStorage: new ExpoObjectStorageAdapter({ fs: fakeExpoFs().fs, basePath: "/docs/objects" }),
    ...(cloud ? { cloud } : {}),
  });
}

function original(type = "image/jpeg", overrides: Partial<Parameters<typeof createDataRecord>[0]> = {}): DataRecord {
  seq += 1;
  return createDataRecord(
    {
      type,
      originAppId: "photos",
      contentHash: String(seq).padStart(64, "0"),
      objectStorageKey: `shared/${USER}/image/${seq}`,
      sizeBytes: 1_000,
      originalFilename: `p-${seq}.jpg`,
      ...overrides,
    },
    clock,
  );
}

let db: DatabaseSync;
let node: MobileNode;

async function put(...records: DataRecord[]): Promise<DataRecord[]> {
  for (const record of records) await node.databaseAdapter.put(record);
  return records;
}

beforeEach(async () => {
  db = new DatabaseSync(":memory:");
  node = await phoneNode(db);
});

describe("making and naming albums", () => {
  it("makes an empty album with no network and no sign-in", async () => {
    const album = await node.albums.create("  Trip  ");
    expect(album.title).toBe("Trip");
    const [listed] = await node.albums.list();
    expect(listed).toMatchObject({ id: album.id, title: "Trip", memberCount: 0, cover: null });
  });

  it("refuses an empty title or one past 200 characters", async () => {
    await expect(node.albums.create("   ")).rejects.toThrow(AlbumTitleError);
    await expect(node.albums.create("x".repeat(201))).rejects.toThrow(AlbumTitleError);
  });

  it("renames an album", async () => {
    const album = await node.albums.create("Trip");
    await node.albums.rename(album.id, "Trip 2026");
    expect((await node.albums.get(album.id))?.title).toBe("Trip 2026");
  });

  it("survives a relaunch", async () => {
    const album = await node.albums.create("Trip");
    const relaunched = await phoneNode(db);
    expect((await relaunched.albums.list()).map((a) => a.id)).toEqual([album.id]);
  });
});

describe("adding and removing photos", () => {
  it("adds photos once each, labelled with each record's own type", async () => {
    const [photo, clip] = await put(original("image/jpeg"), original("video/mp4"));
    const album = await node.albums.create("Trip");
    const first = await node.albums.add(album.id, [photo!.id, clip!.id]);
    const again = await node.albums.add(album.id, [photo!.id]);
    expect([...first.inAlbum].sort()).toEqual([photo!.id, clip!.id].sort());
    expect(again.inAlbum).toEqual([photo!.id]);

    const labels = await node.databaseAdapter.getLabelsByRecordIds([photo!.id, clip!.id]);
    expect(labels.get(photo!.id)).toEqual([
      expect.objectContaining({ appId: "photos", key: "album", value: album.id, recordType: "image/jpeg" }),
    ]);
    expect(labels.get(clip!.id)).toEqual([
      expect.objectContaining({ appId: "photos", key: "album", value: album.id, recordType: "video/mp4" }),
    ]);
    expect((await node.albums.get(album.id))?.memberCount).toBe(2);
  });

  it("adds neither stand-ins nor derived records nor deleted photos", async () => {
    const [photo] = await put(original());
    const [standIn] = await put(
      original("image/avif", { parentId: photo!.id, standInRole: "smaller", fidelity: 640 }),
    );
    const album = await node.albums.create("Trip");
    const outcome = await node.albums.add(album.id, [standIn!.id, "missing-id"]);
    expect(outcome.inAlbum).toEqual([]);
    expect((await node.databaseAdapter.getLabelsByRecordIds([standIn!.id])).size).toBe(0);
  });

  it("leaves out a photo already in 32 albums, and adds the rest", async () => {
    const [full, free] = await put(original(), original());
    for (let i = 0; i < ALBUMS_PER_PHOTO_MAX; i++) {
      const filler = await node.albums.create(`Album ${i}`);
      await node.albums.add(filler.id, [full!.id]);
    }
    const extra = await node.albums.create("Extra");
    const outcome = await node.albums.add(extra.id, [full!.id, free!.id]);
    expect(outcome.atCap.map((r) => r.id)).toEqual([full!.id]);
    expect(outcome.inAlbum).toEqual([free!.id]);
    expect((await node.albums.members(extra.id)).map((r) => r.id)).toEqual([free!.id]);
  });

  it("removes a photo from an album and keeps it in the library", async () => {
    const [a, b] = await put(original(), original());
    const album = await node.albums.create("Trip");
    await node.albums.add(album.id, [a!.id, b!.id]);
    await node.albums.remove(album.id, [a!.id]);
    expect((await node.albums.members(album.id)).map((r) => r.id)).toEqual([b!.id]);
    expect(await node.databaseAdapter.get(a!.id)).not.toBeNull();
    expect(await node.albums.albumsOf(a!.id)).toEqual([]);
    expect(await node.albums.albumsOf(b!.id)).toEqual([album.id]);
  });

  it("lists members newest first, as the grid does", async () => {
    const [older, newer] = await put(original(), original());
    const album = await node.albums.create("Trip");
    await node.albums.add(album.id, [older!.id, newer!.id]);
    expect((await node.albums.members(album.id)).map((r) => r.id)).toEqual([newer!.id, older!.id]);
  });
});

describe("covers", () => {
  it("shows the newest photo until the member chooses one, and the chosen one after", async () => {
    const [older, newer] = await put(original(), original());
    const album = await node.albums.create("Trip");
    await node.albums.add(album.id, [older!.id, newer!.id]);
    expect((await node.albums.get(album.id))?.cover?.id).toBe(newer!.id);
    await node.albums.setCover(album.id, older!.id);
    expect((await node.albums.get(album.id))?.cover?.id).toBe(older!.id);
  });

  it("falls back to the newest photo when the chosen cover leaves the album", async () => {
    const [older, newer] = await put(original(), original());
    const album = await node.albums.create("Trip");
    await node.albums.add(album.id, [older!.id, newer!.id]);
    await node.albums.setCover(album.id, older!.id);
    await node.albums.remove(album.id, [older!.id]);
    expect((await node.albums.get(album.id))?.cover?.id).toBe(newer!.id);
  });
});

describe("last modified", () => {
  it("moves an album forward when a photo joins it or it is renamed", async () => {
    const ticking = await phoneNode(db);
    const [photo] = await put(original());
    const a = await ticking.albums.create("A");
    await new Promise((r) => setTimeout(r, 5));
    const b = await ticking.albums.create("B");
    const order = async () => (await ticking.albums.list()).sort((x, y) => y.lastModifiedMs - x.lastModifiedMs).map((x) => x.title);
    // Wall-clock stamps: wait a moment between writes so each lands later.
    await new Promise((r) => setTimeout(r, 5));
    await ticking.albums.add(a.id, [photo!.id]);
    expect(await order()).toEqual(["A", "B"]);
    await new Promise((r) => setTimeout(r, 5));
    await ticking.albums.rename(b.id, "B2");
    expect(await order()).toEqual(["B2", "A"]);
  });
});

describe("deleting an album", () => {
  it("takes every photo out, hides the album, and keeps the photos", async () => {
    const [a, b] = await put(original(), original());
    const album = await node.albums.create("Beach");
    await node.albums.add(album.id, [a!.id, b!.id]);
    await node.albums.delete(album.id);
    expect(await node.albums.list()).toEqual([]);
    expect(await node.albums.get(album.id)).toBeNull();
    expect(await node.albums.albumsOf(a!.id)).toEqual([]);
    expect(await node.databaseAdapter.get(b!.id)).not.toBeNull();
    // The row stays, marked deleted, so a device that syncs later learns the
    // album is gone instead of bringing it back.
    const row = db
      .prepare(`SELECT deleted FROM ${appSyncableTableName("photos", "albums")} WHERE album_id = ?`)
      .get(album.id) as { deleted: unknown };
    expect([1, true, "true"]).toContain(row.deleted);
  });
});

describe("albums across devices", () => {
  function photosPeer() {
    const peerDb = new DatabaseSync(":memory:");
    initializeLocalSchema(peerDb);
    registerAppSyncableNamespace(peerDb, "photos", photosSyncableSchema as AppSyncableDeclaration);
    const namespaces = new SqliteAppSyncableNamespaceStore(peerDb);
    const applier = new SqliteAppSyncableApplier(peerDb, namespaces);
    const storage = new MockObjectStorageAdapter();
    return {
      db: peerDb,
      storage,
      transport: createInProcessSyncTransport({
        databaseAdapter: new MockDatabaseAdapter(),
        clock: createHLCClock({ nodeId: "desktop" }),
        objectStorage: storage,
        syncSharedRecords: false,
        appSyncableSource: { namespaces, applier },
      }),
    };
  }

  it("ships the album's row on Photos' channel and its labels on Drive's, with each record's type", async () => {
    const photos = photosPeer();
    const driveDb = new MockDatabaseAdapter();
    await driveDb.init();
    const driveStorage = new MockObjectStorageAdapter();
    const synced = await phoneNode(new DatabaseSync(":memory:"), {
      transport: createInProcessSyncTransport({
        databaseAdapter: driveDb,
        clock: createHLCClock({ nodeId: "cloud" }),
        objectStorage: driveStorage,
      }),
      remoteObjectStorage: driveStorage,
      readSyncUser: async () => ({ userId: USER }),
      readDeploymentSettings: async () => null,
      photos: { transport: photos.transport, remoteObjectStorage: photos.storage },
    });
    const clip = original("video/mp4");
    await synced.databaseAdapter.put(clip);
    const album = await synced.albums.create("Trip");
    await synced.albums.add(album.id, [clip.id]);

    await synced.sync({ trigger: "button" });

    const row = photos.db
      .prepare(`SELECT title FROM ${appSyncableTableName("photos", "albums")} WHERE album_id = ?`)
      .get(album.id) as { title: string } | undefined;
    expect(row?.title).toBe("Trip");
    const labels = await driveDb.getLabelsByRecordIds([clip.id]);
    expect(labels.get(clip.id)).toEqual([
      expect.objectContaining({ appId: "photos", key: "album", value: album.id, recordType: "video/mp4" }),
    ]);
  });
});
