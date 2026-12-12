/**
 * What an update of Photos does to the phone's library (STA-295).
 *
 * Each test starts from a database file that an earlier Photos left
 * (`__tests__/fixtures/`) and opens it through `createMobileNode`, as
 * `bringUpNode` does on the first launch after the update.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { defineMigration } from "@starkeep/storage-adapter";
import {
  LOCAL_MIGRATIONS,
  readLocalLedger,
  type SqliteDatabaseAdapter,
  type SqliteDriver,
} from "@starkeep/storage-sqlite";
import { createUpgradeCopies, PhoneFullError } from "../src/db/upgrade-copy";
import type { MobileNode } from "../src/node";
import { createOpSqliteDriver, type OpSqliteModule } from "../src/db/op-sqlite-driver";
import { ExpoObjectStorageAdapter } from "../src/storage/expo-object-storage";
import {
  cameraRoll,
  diskExpoFs,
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

describe("an update that changes the phone's stored data", () => {
  /**
   * A stand-in for a later release's upgrade, which rewrites stored values in
   * place, as the first real one will. It renames the files, which the grid
   * does not show, so the photos themselves must not change.
   */
  const rewritesNames = defineMigration({
    id: "0002_names",
    steps: [
      { kind: "rewriteKeyPrefix", table: "shared_records", column: "original_filename", key: "id", from: "IMG_", to: "PIC_" },
      { kind: "renameTable", from: "shared_app_install_steps", to: "app_install_steps" },
    ],
    pendingChanges: "carried",
  });
  const migrations = [...LOCAL_MIGRATIONS, rewritesNames];
  const copyPath = () => `${folder.path}.before-0002_names`;

  /** Launch the updated Photos, in a process of its own. */
  function launchUpdated(more: { sqliteDriver?: SqliteDriver; freeBytes?: () => number | null } = {}) {
    const copies = createUpgradeCopies({
      fs: diskExpoFs,
      databasePath: folder.uri,
      freeBytes: more.freeBytes ?? (() => Number.MAX_SAFE_INTEGER),
    });
    const node = launch({
      more: {
        migrate: { migrations, backupPath: copies.backupPath },
        ...(more.sqliteDriver ? { sqliteDriver: more.sqliteDriver } : {}),
      },
    });
    return { copies, node };
  }

  beforeEach(() => layDownLibrary(folder.path, "library-storage-sqlite-0.10.2"));

  it("keeps every photo, and photos taken afterwards reach the member's computer (PHOTOS-MOBSYNC-051)", async () => {
    const { node, copies } = launchUpdated();
    const phone = await node;
    expect(resultOf(phone)?.ran).toEqual(["0001_baseline", "0002_names"]);
    expect(await shownPhotos(phone)).toEqual(photoHashes(FIXTURE_PHOTOS.all));

    roll.take(6);
    await importRoll(phone, roll);
    await phone.sync();
    await phone.uploads!.drain();
    expect(await photosOnComputer(cloud)).toEqual(photoHashes([...FIXTURE_PHOTOS.all, 6]));

    // The copy holds the library as it was, and stays for this run.
    copies.removeEarlier();
    const names = (db: DatabaseSync) =>
      (db.prepare("SELECT original_filename AS name FROM shared_records ORDER BY name").all() as { name: string }[]).map(
        (row) => row.name,
      );
    const copy = new DatabaseSync(copyPath(), { readOnly: true });
    expect(names(copy)).toEqual([1, 2, 3, 4, 5].map((n) => `IMG_000${n}.jpg`));
    copy.close();
    await quit(phone);

    // The next launch shows the library, and then removes the copy.
    const next = launchUpdated();
    expect(await shownPhotos(await next.node)).toHaveLength(6);
    next.copies.removeEarlier();
    expect(existsSync(copyPath())).toBe(false);
  });

  it("shows every photo once after the phone closed Photos during the upgrade (PHOTOS-MOBSYNC-052)", async () => {
    const before = allRows(folder.path);
    const stopped = launchUpdated({ sqliteDriver: createOpSqliteDriver(stoppingAt(/RENAME TO/)) });
    await expect(stopped.node).rejects.toThrow(/stopped/);
    // The photos not yet synced are still queued, and no name was rewritten.
    const { platform_schema_migrations: _ledger, ...after } = allRows(folder.path);
    expect(after).toEqual(before);

    const phone = await launchUpdated().node;
    expect(resultOf(phone)?.ran).toEqual(["0002_names"]);
    expect(await shownPhotos(phone)).toEqual(photoHashes(FIXTURE_PHOTOS.all));
    await seedFixtureCloud(cloud, phone);
    await phone.sync();
    await phone.uploads!.drain();
    expect(await photosOnComputer(cloud)).toEqual(photoHashes(FIXTURE_PHOTOS.all));
  });

  it("copies the library where the folder's name holds a quote", async () => {
    const path = join(dirname(folder.path), "it's here", "local.sqlite");
    mkdirSync(dirname(path));
    layDownLibrary(path, "library-storage-sqlite-0.10.2");
    const copies = createUpgradeCopies({
      fs: diskExpoFs,
      databasePath: `file://${path}`,
      freeBytes: () => Number.MAX_SAFE_INTEGER,
    });
    const phone = await launch({ databasePath: `file://${path}`, more: { migrate: { migrations, backupPath: copies.backupPath } } });
    expect(await shownPhotos(phone)).toEqual(photoHashes(FIXTURE_PHOTOS.all));
    expect(allRows(`${path}.before-0002_names`).shared_records).toHaveLength(FIXTURE_PHOTOS.all.length);
  });

  it("replaces a copy that the phone stopped writing, so the copy kept is whole", async () => {
    writeFileSync(copyPath(), new Uint8Array(5000).fill(7));
    await launchUpdated().node;
    const copy = new DatabaseSync(copyPath(), { readOnly: true });
    expect(copy.prepare("SELECT count(*) AS n FROM shared_records").get()).toEqual({ n: 5 });
    copy.close();
  });

  it("changes nothing on a phone too full for the copy, and opens once there is room", async () => {
    const before = allRows(folder.path);
    let free = 1_000_000;
    const full = launchUpdated({ freeBytes: () => free });
    await expect(full.node).rejects.toThrow(PhoneFullError);
    const { platform_schema_migrations: _ledger, ...after } = allRows(folder.path);
    expect(after).toEqual(before);
    expect(existsSync(copyPath())).toBe(false);

    free = Number.MAX_SAFE_INTEGER;
    const phone = await launchUpdated({ freeBytes: () => free }).node;
    expect(await shownPhotos(phone)).toEqual(photoHashes(FIXTURE_PHOTOS.all));
  });
});
