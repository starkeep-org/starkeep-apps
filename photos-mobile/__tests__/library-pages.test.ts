/**
 * Reading the library again after the member scrolled far, over a real SQLite
 * database: the tiles kept by id and the pages read on from them must meet
 * without a gap or a repeat (PHOTOS-MOBSYNC-070).
 */
import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { createDataRecord, createHLCClock } from "@starkeep/protocol-primitives";
import type { ObjectStorageAdapter } from "@starkeep/storage-adapter";
import { createMobileNode } from "../src/node";
import { createOpSqliteDriver, type OpSqliteConnection } from "../src/db/op-sqlite-driver";
import { ExpoObjectStorageAdapter } from "../src/storage/expo-object-storage";
import { continuing, readPages, rereadLibrary } from "../src/library-pages";
import type { LibraryDeps } from "../src/library";
import { fakeExpoFs } from "./helpers/fake-expo-fs";

const GRID = { tileSize: 130, devicePixelRatio: 2 };
const LIMIT = 4;

async function library() {
  const db = new DatabaseSync(":memory:");
  const connection: OpSqliteConnection = {
    executeSync(query: string, params?: unknown[]) {
      const stmt = db.prepare(query);
      if (stmt.columns().length > 0) return { rows: stmt.all(...((params ?? []) as never[])) as unknown[] };
      stmt.run(...((params ?? []) as never[]));
      return { rows: [] };
    },
    close() {},
  };
  const node = await createMobileNode({
    nodeId: "phone",
    databasePath: "/data/starkeep/local.sqlite",
    sqliteDriver: createOpSqliteDriver({ open: () => connection }),
    localObjectStorage: new ExpoObjectStorageAdapter({ fs: fakeExpoFs().fs, basePath: "/docs/objects" }),
  });
  const clock = createHLCClock({ nodeId: "phone" });
  const files = new Set<string>();
  let seq = 0;
  const deps: LibraryDeps = {
    database: node.databaseAdapter,
    objectStorage: {
      localFileUriFor: (key: string) => (files.has(key) ? `file:///${key}` : null),
    } as unknown as ObjectStorageAdapter,
    aliases: null,
  };
  return {
    deps,
    async add(count: number, withFiles: boolean): Promise<string[]> {
      const ids: string[] = [];
      for (let i = 0; i < count; i += 1) {
        seq += 1;
        const record = createDataRecord(
          {
            type: "image/jpeg",
            originAppId: "photos",
            contentHash: String(seq).padStart(64, "0"),
            objectStorageKey: `common-data/image/${seq}`,
            sizeBytes: 1,
            originalFilename: `${seq}.jpg`,
          },
          clock,
        );
        await node.databaseAdapter.put(record);
        if (withFiles) files.add(record.objectStorageKey!);
        ids.unshift(record.id);
      }
      return ids;
    },
  };
}

const idsOf = (read: { readonly items: readonly { readonly record: { readonly id: string } }[] }) =>
  read.items.map((item) => item.record.id);

describe("reading the library again while its newest photos wait", () => {
  it("keeps as many tiles as asked for, and reads on from the last one", async () => {
    const { deps, add } = await library();
    const older = await add(30, true);
    const options = { limit: LIMIT, grid: GRID };
    const loaded = await readPages(deps, { ...options, cursor: null, wanted: 22, maxPages: Infinity });
    expect(idsOf(loaded)).toEqual(older.slice(0, 24));

    await add(20, false);
    // Fewer than the grid holds, as after a long scroll.
    const again = await rereadLibrary(deps, { ...options, wanted: 10, maxPages: 2, previous: loaded });
    expect(idsOf(again)).toEqual(older.slice(0, 10));
    expect(again.waiting.length).toBeGreaterThan(0);
    const rest = await readPages(deps, { ...options, cursor: again.nextCursor, wanted: Infinity, maxPages: Infinity });
    expect([...idsOf(again), ...idsOf(rest)]).toEqual(older);

    // All that the grid holds: the next page follows the last one it read.
    const all = await rereadLibrary(deps, { ...options, wanted: 24, maxPages: 2, previous: loaded });
    expect(idsOf(all)).toEqual(older.slice(0, 24));
    const tail = await readPages(deps, { ...options, cursor: all.nextCursor, wanted: Infinity, maxPages: Infinity });
    expect([...idsOf(all), ...idsOf(tail)]).toEqual(older);
  });

  it("knows the place of each photo that waits, also below the photos it read again", async () => {
    const { deps, add } = await library();
    const oldest = await add(3, true);
    const older = await add(20, false);
    const newer = await add(12, true);
    const options = { limit: LIMIT, grid: GRID };
    const loaded = await readPages(deps, { ...options, cursor: null, wanted: 15, maxPages: Infinity });
    const placesOf = (read: typeof loaded) => read.waiting.map(({ record, after }) => [record.id, after]);
    const olderPlaces = older.map((id) => [id, newer.at(-1)]);
    expect(idsOf(loaded)).toEqual([...newer, ...oldest]);
    expect(placesOf(loaded)).toEqual(olderPlaces);

    // The read again stops above the older photos that wait.
    const newest = await add(30, false);
    const again = await rereadLibrary(deps, { ...options, wanted: 15, maxPages: 2, previous: loaded });
    expect(idsOf(again)).toEqual(idsOf(loaded));
    const places = placesOf(again);
    expect(places.slice(0, 2 * LIMIT)).toEqual(newest.slice(0, 2 * LIMIT).map((id) => [id, null]));
    expect(places.slice(-older.length)).toEqual(olderPlaces);
  });

  it("lists a photo once that waits after the last tile a read kept", async () => {
    const { deps, add } = await library();
    const oldest = await add(3, true);
    const [waits] = await add(1, false);
    const newer = await add(5, true);
    const options = { limit: LIMIT, grid: GRID };
    const loaded = await readPages(deps, { ...options, cursor: null, wanted: Infinity, maxPages: Infinity });
    expect(idsOf(loaded)).toEqual([...newer, ...oldest]);

    await add(20, false);
    const again = await rereadLibrary(deps, { ...options, wanted: 5, maxPages: 2, previous: loaded });
    expect(idsOf(again)).toEqual(newer);
    const next = await readPages(deps, { ...options, cursor: again.nextCursor, wanted: Infinity, maxPages: Infinity });
    const lists = [...again.waiting, ...continuing(again.items, next.waiting)].filter(({ record }) => record.id === waits);
    expect(lists.map(({ after }) => after)).toEqual([newer.at(-1)]);
  });
});
