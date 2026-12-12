/**
 * What an update of Photos does to the phone's library (STA-295).
 *
 * Each test starts from a database file that an earlier Photos left
 * (`__tests__/fixtures/`) and opens it through `createMobileNode`, as
 * `bringUpNode` does on the first launch after the update.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readLocalLedger, type SqliteDatabaseAdapter } from "@starkeep/storage-sqlite";
import type { MobileNode } from "../src/node";
import { createOpSqliteDriver, type OpSqliteModule } from "../src/db/op-sqlite-driver";
import { ExpoObjectStorageAdapter } from "../src/storage/expo-object-storage";
import {
  cameraRoll,
  fakeCloud,
  fileOpSqlite,
  FIXTURE_PHOTOS,
  importRoll,
  layDownLibrary,
  openPhone,
  phoneFolder,
  photoHashes,
  photosOnComputer,
  seedFixtureCloud,
  shownPhotos,
  stoppingAt,
  type CameraRoll,
  type FakeCloud,
} from "./helpers/phone";

let folder: ReturnType<typeof phoneFolder>;
let roll: CameraRoll;
let cloud: FakeCloud;
const open = new Set<MobileNode>();

async function launch(more: Partial<Parameters<typeof openPhone>[0]> = {}): Promise<MobileNode> {
  const node = await openPhone({ databasePath: folder.uri, roll, cloud: cloud.connect(), ...more });
  open.add(node);
  return node;
}
async function quit(node: MobileNode): Promise<void> {
  open.delete(node);
  await node.close();
}

const resultOf = (node: MobileNode) => (node.databaseAdapter as SqliteDatabaseAdapter).migrationResult;

/** Every row of every table, as the file holds them. */
function allRows(path: string): Record<string, unknown[]> {
  const db = new DatabaseSync(path);
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as { name: string }[];
    return Object.fromEntries(tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]));
  } finally {
    db.close();
  }
}

beforeEach(() => {
  folder = phoneFolder();
  roll = cameraRoll(FIXTURE_PHOTOS.all);
  cloud = fakeCloud();
});
afterEach(async () => {
  for (const node of [...open]) await quit(node);
  folder.remove();
});

describe("the update that records upgrades", () => {
  it("keeps every photo, and sends the ones not yet synced (PHOTOS-MOBSYNC-050)", async () => {
    layDownLibrary(folder.path, "library-storage-sqlite-0.10.2");
    const phone = await launch();

    expect(await shownPhotos(phone)).toEqual(photoHashes(FIXTURE_PHOTOS.all));
    const albums = await phone.albums.list();
    expect(albums.map((album) => [album.title, album.memberCount])).toEqual([["Autumn", 2]]);

    await seedFixtureCloud(cloud, phone);
    await phone.sync();
    await phone.uploads!.drain();
    const onComputer = await photosOnComputer(cloud);
    expect(onComputer).toEqual(photoHashes(FIXTURE_PHOTOS.all));
  });

  it("records the upgrades the library holds, and changes no row", async () => {
    layDownLibrary(folder.path, "library-storage-sqlite-0.10.2");
    const before = allRows(folder.path);
    const lines: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));

    const first = await launch({ cloud: undefined, more: { migrate: { build: "photos-mobile 9.9.9" } } });
    expect(resultOf(first)?.outcome).toBe("recorded");
    const ledger = readLocalLedger((first.databaseAdapter as SqliteDatabaseAdapter).getRawDatabase());
    expect(ledger?.map((row) => [row.id, row.build])).toEqual([["0001_baseline", "photos-mobile 9.9.9"]]);
    await quit(first);

    const { platform_schema_migrations: _ledger, ...after } = allRows(folder.path);
    expect(after).toEqual(before);

    const second = await launch({ cloud: undefined });
    expect(resultOf(second)?.outcome).toBe("current");
    log.mockRestore();
    // The device session reads the outcome from these lines.
    expect(lines.filter((line) => line.startsWith("[library]"))).toEqual([
      "[library] local.sqlite: upgrading to 0001_baseline.",
      "[library] local.sqlite: recorded at 0001_baseline.",
      "[library] local.sqlite: current, 0001_baseline.",
    ]);
  });

  it("finds the library unchanged after the first launch stopped in the middle", async () => {
    layDownLibrary(folder.path, "library-storage-sqlite-0.10.2");
    const before = allRows(folder.path);
    // The phone stops while Photos writes its upgrade record, the last
    // statement before the commit.
    await expect(
      launch({ more: { sqliteDriver: createOpSqliteDriver(stoppingAt(/INSERT OR REPLACE INTO platform_schema_migrations/)) } }),
    ).rejects.toThrow(/stopped/);
    expect(allRows(folder.path)).toEqual(before);

    const phone = await launch();
    expect(resultOf(phone)?.outcome).toBe("recorded");
    expect(await shownPhotos(phone)).toEqual(photoHashes(FIXTURE_PHOTOS.all));
  });

  it("closes the database when the node cannot come up, so another try starts clean", async () => {
    let closed = 0;
    const counting: OpSqliteModule = {
      open(options) {
        const connection = fileOpSqlite.open(options);
        return { ...connection, close: () => ((closed += 1), connection.close()) };
      },
    };
    const files = new ExpoObjectStorageAdapter({ fs: roll.fs, basePath: "/docs/objects" });
    files.init = async () => {
      throw new Error("no space left on device");
    };
    await expect(
      launch({ more: { sqliteDriver: createOpSqliteDriver(counting), localObjectStorage: files } }),
    ).rejects.toThrow(/no space left/);
    expect(closed).toBe(1);
  });

  it("opens the oldest layout in use, and takes in and sends photos with it", async () => {
    layDownLibrary(folder.path, "empty-storage-sqlite-0.5.0");
    const phone = await launch();
    phone.importWithoutPull();
    await importRoll(phone, roll);
    await phone.sync();
    await phone.uploads!.drain();
    expect(await shownPhotos(phone)).toEqual(photoHashes(FIXTURE_PHOTOS.all));
    expect(await cloud.holds(1)).toBe(true);
  });
});
