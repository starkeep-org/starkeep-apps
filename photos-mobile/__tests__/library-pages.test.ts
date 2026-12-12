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
import { readPages, rereadLibrary } from "../src/library-pages";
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
    expect(again.waiting).toBe(true);
    const rest = await readPages(deps, { ...options, cursor: again.nextCursor, wanted: Infinity, maxPages: Infinity });
    expect([...idsOf(again), ...idsOf(rest)]).toEqual(older);

    // All that the grid holds: the next page follows the last one it read.
    const all = await rereadLibrary(deps, { ...options, wanted: 24, maxPages: 2, previous: loaded });
    expect(idsOf(all)).toEqual(older.slice(0, 24));
    const tail = await readPages(deps, { ...options, cursor: all.nextCursor, wanted: Infinity, maxPages: Infinity });
    expect([...idsOf(all), ...idsOf(tail)]).toEqual(older);
  });
});
