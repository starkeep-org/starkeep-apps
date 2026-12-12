/**
 * What an update of Photos does to the phone's library (STA-295).
 *
 * Each test starts from a database file that an earlier Photos left
 * (`__tests__/fixtures/`) and opens it through `createMobileNode`, as
 * `bringUpNode` does on the first launch after the update. The update moves
 * the library to the common data layout: new names for its tables, its file
 * keys and its folder of files.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readLocalLedger, type SqliteDatabaseAdapter } from "@starkeep/storage-sqlite";
import { createUpgradeCopies, PhoneFullError, UPGRADE_HEADROOM_BYTES } from "../src/db/upgrade-copy";
import { libraryProblemOf } from "../src/library-problem";
import { openMotionPhoto } from "../src/media/motion-photo-playback";
import type { MobileNode } from "../src/node";
import { createOpSqliteDriver, type OpSqliteModule } from "../src/db/op-sqlite-driver";
import { ExpoObjectStorageAdapter, type ExpoDirectory, type ExpoFile } from "../src/storage/expo-object-storage";
import {
  cameraRoll,
  diskExpoFs,
  fakeCloud,
  fileOpSqlite,
  FIXTURE_PHOTOS,
  fixtureFiles,
  importRoll,
  layDownLibrary,
  layDownRelease1,
  MOTION_PHOTO,
  noRoomToGrow,
  openPhone,
  PHONE_USER,
  phoneFolder,
  photoBytes,
  photoHash,
  photoHashes,
  photosOnComputer,
  RELEASE_1_PHOTOS,
  seedFixtureCloud,
  seedRelease1Cloud,
  shownPhotos,
  stoppingAfter,
  stoppingAt,
  UNSIGNED_PHOTOS,
  type CameraRoll,
  type FakeCloud,
} from "./helpers/phone";

const OLD_FOLDER = "/docs/objects/shared";
const NEW_FOLDER = "/docs/objects/common-data";
const ALL_UPGRADES = ["0001_baseline", "0002_common_data", "photos-mobile/0001"];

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

const rawOf = (node: MobileNode) => (node.databaseAdapter as SqliteDatabaseAdapter).getRawDatabase();
const resultOf = (node: MobileNode) => (node.databaseAdapter as SqliteDatabaseAdapter).migrationResult;

type Rows = Record<string, unknown[]>;

/** Every row of every table, as the file holds them, without the record of upgrades. */
function allRows(path: string): Rows {
  const db = new DatabaseSync(path);
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as { name: string }[];
    return Object.fromEntries(
      tables
        .filter(({ name }) => name !== "platform_schema_migrations")
        .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
    );
  } finally {
    db.close();
  }
}

/** The upgrades that the file at `path` holds. */
function ledgerOf(path: string): string[] {
  const db = new DatabaseSync(path);
  try {
    return (db.prepare("SELECT id FROM platform_schema_migrations").all() as { id: string }[]).map((row) => row.id);
  } finally {
    db.close();
  }
}

/** `rows` under the names of the common data layout: the same rows, with every file key rewritten. */
function renamed(rows: Rows): Rows {
  const tableName = (name: string) => {
    if (/^shared_(access|app)_/.test(name)) return name.replace("shared_", "platform_");
    if (name === "app_syncable_namespaces" || name === "retained_app_data") return `platform_${name}`;
    return name.replace(/^shared_/, "common_data_");
  };
  const value = (v: unknown) => (typeof v === "string" ? v.replace(/^shared\//, "common-data/") : v);
  return Object.fromEntries(
    Object.entries(rows)
      .map(([name, list]): [string, unknown[]] => [
        tableName(name),
        (list as Record<string, unknown>[]).map((row) =>
          Object.assign(Object.create(null), Object.fromEntries(Object.entries(row).map(([k, v]) => [k, value(v)]))),
        ),
      ])
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/** The phone's stored files by key, with their bytes. */
const storedFiles = () =>
  Object.fromEntries(
    [...roll.files]
      .filter(([path]) => path.startsWith("/docs/objects/"))
      .map(([path, bytes]) => [path.slice("/docs/objects/".length), Buffer.from(bytes).toString("base64")])
      .sort(([a], [b]) => (a! < b! ? -1 : 1)),
  );
const renamedFiles = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([key, bytes]) => [key.replace(/^shared\//, "common-data/"), bytes]));

/** Every photo and preview of the library opens on the phone. */
async function expectEveryFileOpens(phone: MobileNode): Promise<void> {
  const { records } = await phone.databaseAdapter.query({ limit: 1000 });
  for (const record of records) {
    expect(phone.objectStorage.localFileUriFor?.(record.objectStorageKey!), record.originalFilename ?? record.id).toBeTruthy();
    expect((await phone.objectStorage.get(record.objectStorageKey!))!.size).toBe(record.sizeBytes);
  }
}

/** Make `method` of a file or a folder throw. */
function fail(entry: ExpoFile | ExpoDirectory, method: string, message: string): void {
  Object.defineProperty(entry, method, {
    value: () => {
      throw new Error(message);
    },
  });
}

/** The phone refuses to rename a folder, and `breakIt` changes each file and folder that the app then walks. */
function breakStorage(breakIt: (entry: ExpoFile | ExpoDirectory) => void): void {
  const { directory } = roll.fs;
  const broken = <T extends ExpoFile | ExpoDirectory>(entry: T): T => {
    if ("list" in entry) {
      const list = entry.list.bind(entry);
      Object.defineProperty(entry, "list", { value: () => list().map(broken) });
      fail(entry, "rename", "not permitted");
    }
    breakIt(entry);
    return entry;
  };
  roll.fs.directory = (path) => broken(directory(path));
}

beforeEach(() => {
  folder = phoneFolder();
  roll = cameraRoll(FIXTURE_PHOTOS.all);
  cloud = fakeCloud();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(async () => {
  for (const node of [...open]) await quit(node);
  folder.remove();
  vi.restoreAllMocks();
});

describe("a library from before upgrade records", () => {
  it("keeps every photo, and sends the ones not yet synced (PHOTOS-MOBSYNC-050)", async () => {
    layDownLibrary(folder.path, "library-storage-sqlite-0.10.2");
    const phone = await launch();

    expect(await shownPhotos(phone)).toEqual(photoHashes(FIXTURE_PHOTOS.all));
    const albums = await phone.albums.list();
    expect(albums.map((album) => [album.title, album.memberCount])).toEqual([["Autumn", 2]]);

    await seedFixtureCloud(cloud, phone);
    await phone.sync();
    await phone.uploads!.drain();
    expect(await photosOnComputer(cloud)).toEqual(photoHashes(FIXTURE_PHOTOS.all));
  });

  it("runs both releases' upgrades in one launch, and changes nothing but names (PHOTOS-MOBSYNC-063)", async () => {
    layDownLibrary(folder.path, "library-storage-sqlite-0.10.2");
    const before = allRows(folder.path);
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));

    const first = await launch({ cloud: undefined, more: { migrate: { build: "photos-mobile 9.9.9" } } });
    expect(resultOf(first)?.outcome).toBe("recorded");
    expect(readLocalLedger(rawOf(first))?.map((row) => [row.id, row.build])).toEqual(
      ALL_UPGRADES.map((id) => [id, "photos-mobile 9.9.9"]),
    );
    expect(await shownPhotos(first)).toEqual(photoHashes(FIXTURE_PHOTOS.all));
    expect((await first.albums.list()).map((album) => [album.title, album.memberCount])).toEqual([["Autumn", 2]]);
    const { records } = await first.databaseAdapter.query({ limit: 1000 });
    const photo = records.find((r) => r.contentHash === photoHash(1))!;
    expect(await first.captions.get(photo.id)).toBe("The bridge");
    await quit(first);
    expect(allRows(folder.path)).toEqual(renamed(before));

    const second = await launch({ cloud: undefined });
    expect(resultOf(second)?.outcome).toBe("current");
    // The device session reads the outcome from these lines.
    expect(lines.filter((line) => line.startsWith("[library]"))).toEqual([
      ...ALL_UPGRADES.map((id) => `[library] local.sqlite: upgrading to ${id}.`),
      "[library] local.sqlite: recorded at 0001_baseline.",
      "[library] local.sqlite: upgraded 0001_baseline → 0002_common_data.",
      "[library] local.sqlite: current, 0002_common_data.",
    ]);
  });

  it("finds the library unchanged after the first launch stopped in the middle", async () => {
    layDownLibrary(folder.path, "library-storage-sqlite-0.10.2");
    const before = allRows(folder.path);
    // The phone stops while Photos writes its first upgrade record, the last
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

describe("a library of release 1", () => {
  const copyPath = () => `${folder.path}.before-0002_common_data`;

  /** Launch the updated Photos, in a process of its own. */
  function launchUpdated(
    more: { sqlite?: OpSqliteModule; freeBytes?: () => number | null; signedOut?: boolean; withoutCopy?: boolean } = {},
  ) {
    const copies = createUpgradeCopies({
      fs: diskExpoFs,
      databasePath: folder.uri,
      freeBytes: more.freeBytes ?? (() => Number.MAX_SAFE_INTEGER),
    });
    const node = launch({
      ...(more.signedOut ? { cloud: undefined } : {}),
      more: {
        migrate: { copies: more.withoutCopy ? copies.skipped() : copies },
        ...(more.sqlite ? { sqliteDriver: createOpSqliteDriver(more.sqlite) } : {}),
      },
    });
    return { copies, node };
  }

  beforeEach(() => {
    roll = cameraRoll(RELEASE_1_PHOTOS.roll);
    layDownRelease1(folder.path, roll);
  });

  it("keeps previews, albums, captions and motion photos, without a network connection (PHOTOS-MOBSYNC-060)", async () => {
    const phone = await launchUpdated({ signedOut: true }).node;
    expect(await shownPhotos(phone)).toEqual(photoHashes(RELEASE_1_PHOTOS.all));
    await expectEveryFileOpens(phone);

    const { records } = await phone.databaseAdapter.query({ limit: 1000 });
    const photo = (n: number) => records.find((r) => r.contentHash === photoHash(n))!;
    const [album] = await phone.albums.list();
    expect(album!.title).toBe("Autumn");
    expect((await phone.albums.members(album!.id)).map((r) => r.id).sort()).toEqual([photo(1).id, photo(2).id].sort());
    expect(await phone.captions.get(photo(1).id)).toBe("The bridge");

    const clip = await openMotionPhoto(
      {
        fs: roll.fs,
        index: phone.motionIndex!,
        objectStorage: phone.objectStorage,
        aliases: phone.mediaAliases,
        cachePath: (...segments) => ["/cache", ...segments].join("/"),
      },
      photo(MOTION_PHOTO),
    );
    expect(roll.files.get(clip!.uri)).toEqual(photoBytes(MOTION_PHOTO).slice(-256));
    // From the index, without a scan of the whole photo.
    expect(phone.motionIndex!.withMotion([photo(MOTION_PHOTO).objectStorageKey!])).toEqual(
      new Set([photo(MOTION_PHOTO).objectStorageKey!]),
    );

    const computersPhoto = await phone.objectStorage.get(photo(RELEASE_1_PHOTOS.fromComputer).objectStorageKey!);
    expect(computersPhoto!.data).toEqual(photoBytes(RELEASE_1_PHOTOS.fromComputer));
  });

  it("changes nothing but names, and moves the files in one step", async () => {
    // What a library of release 1 can hold, and the fixture does not.
    const db = new DatabaseSync(folder.path);
    const key = (hash: string) => `'shared/${PHONE_USER}/video/${hash.slice(0, 2)}/${hash}'`;
    const [fetched, sent, wanted] = ["ab12", "cd34", "ef56"].map(key);
    db.exec(`
      UPDATE acquisition_scan_cursor SET cursor = ${fetched};
      UPDATE full_derivation_cursor SET cursor = ${fetched};
      INSERT INTO shared_object_availability VALUES (${wanted}, 'archived', 'DEEP_ARCHIVE', 12, NULL, NULL, 1797084632300);
      -- A file that the phone knows by its key alone, and one that it waits for.
      INSERT INTO resident_keys VALUES (${fetched}, ${fetched}, 10, 'kept', 1797084632300, 1, 1, 0, 0);
      INSERT INTO resident_keys VALUES (${wanted}, 'Z1', 10, 'original:video', 1797084632300, 0, 0, 1, 0);
      INSERT INTO upload_queue VALUES ('starkeep-drive', ${fetched}, '01a26a9754e0:0000:phone-a', 'phone-a', NULL, 'Z2', 10, ${fetched}, NULL, 'full', 2, 0, 'HTTP 503', 'ready', 0);
      INSERT INTO upload_sent VALUES ('starkeep-drive', ${sent}, '01a26a9754e1:0000:phone-a', 'phone-a', NULL, 'Z3', 10, ${sent}, NULL, 'full', 1797084632300);
      INSERT INTO shared_record_video_metadata (record_id, record_type, duration_ms) VALUES ('Z1', 'video/mp4', 1500);
    `);
    db.close();
    const rows = allRows(folder.path);
    const files = storedFiles();
    const phone = await launchUpdated({ signedOut: true }).node;
    expect(resultOf(phone)?.ran).toEqual(ALL_UPGRADES.slice(1));
    await quit(phone);

    const after = allRows(folder.path);
    expect(after).toEqual(renamed(rows));
    // No table of a later build keeps an old key unseen.
    expect(JSON.stringify(after)).not.toContain("shared/");
    expect(storedFiles()).toEqual(renamedFiles(files));
    expect(roll.state.renames).toEqual([{ from: OLD_FOLDER, to: NEW_FOLDER }]);
    expect(roll.state.moves).toEqual([]);
  });

  it("keeps every photo, and photos taken afterwards reach the member's computer (PHOTOS-MOBSYNC-051)", async () => {
    const before = allRows(folder.path);
    const { node, copies } = launchUpdated();
    const phone = await node;
    expect(await shownPhotos(phone)).toEqual(photoHashes(RELEASE_1_PHOTOS.all));

    await seedRelease1Cloud(cloud, phone);
    roll.take(6);
    await importRoll(phone, roll);
    await phone.sync();
    await phone.uploads!.drain();
    // Photos 4 and 5 waited since before the update, and 6 came after it.
    const onComputer = await photosOnComputer(cloud);
    expect(onComputer).toEqual(expect.arrayContaining(photoHashes([...RELEASE_1_PHOTOS.all, 6])));

    // One copy holds the library as it was, and stays for this run.
    copies.removeEarlier();
    expect(allRows(copyPath())).toEqual(before);
    expect(resultOf(phone)?.backups).toEqual([copyPath()]);
    await quit(phone);

    // The next launch shows the library, and then removes the copy.
    const next = launchUpdated();
    expect(await shownPhotos(await next.node)).toHaveLength(8);
    next.copies.removeEarlier();
    expect(existsSync(copyPath())).toBe(false);
  });

  it("takes a photo that was deleted before the update off the member's computer (PHOTOS-MOBSYNC-064)", async () => {
    const deleted = photoHash(2);
    const db = new DatabaseSync(folder.path);
    const id = (db.prepare("SELECT id FROM shared_records WHERE content_hash = ?").get(deleted) as { id: string }).id;
    // What release 1 writes when a member deletes a photo, with the original last.
    const at = "01a26a976000:0000:phone-a";
    for (const own of ["parent_id", "id"]) {
      const photo = `SELECT id FROM shared_records WHERE ${own} = '${id}'`;
      db.exec(`
        UPDATE shared_record_labels SET deleted_at = '${at}', updated_at = '${at}' WHERE record_id IN (${photo});
        UPDATE shared_record_image_metadata SET deleted_at = '${at}' WHERE record_id IN (${photo});
        UPDATE shared_records SET deleted_at = '${at}', updated_at = '${at}', stand_in_slot = NULL WHERE ${own} = '${id}';
      `);
    }
    db.close();

    const phone = await launchUpdated().node;
    const left = RELEASE_1_PHOTOS.all.filter((n) => n !== 2);
    expect(await shownPhotos(phone)).toEqual(photoHashes(left));
    expect((await phone.albums.list()).map((album) => [album.title, album.memberCount])).toEqual([["Autumn", 1]]);

    await seedRelease1Cloud(cloud, phone);
    // The cloud still holds the photo as it was.
    const { records } = await phone.databaseAdapter.query({ limit: 1000 });
    for (const record of records.filter((r) => r.deletedAt !== null)) {
      await cloud.database.put({ ...record, deletedAt: null, updatedAt: record.createdAt });
    }
    expect(await photosOnComputer(cloud)).toContain(deleted);
    await phone.sync();
    await phone.uploads!.drain();
    const onComputer = await photosOnComputer(cloud);
    expect(onComputer).not.toContain(deleted);
    expect(onComputer).toEqual(expect.arrayContaining(photoHashes(left)));
  });

  it("opens once when the screen and a background window launch it together", async () => {
    const rows = allRows(folder.path);
    const nodes = await Promise.all([launchUpdated({ signedOut: true }).node, launchUpdated({ signedOut: true }).node]);
    for (const node of nodes) {
      await expectEveryFileOpens(node);
      await quit(node);
    }
    expect(allRows(folder.path)).toEqual(renamed(rows));
  });

  describe("that a stop interrupts", () => {
    /** What every stop must leave for the next launch: the whole library, once. */
    async function expectWholeLibraryAtNextLaunch(rows: Rows, files: Record<string, string>): Promise<void> {
      const phone = await launchUpdated({ signedOut: true }).node;
      await expectEveryFileOpens(phone);
      await quit(phone);
      expect(allRows(folder.path)).toEqual(renamed(rows));
      expect(storedFiles()).toEqual(renamedFiles(files));
    }

    it("shows every photo once, whichever write the stop came at (PHOTOS-MOBSYNC-052)", async () => {
      const rows = allRows(folder.path);
      const files = storedFiles();
      let stops = 0;
      for (; ; stops += 1) {
        folder.remove();
        folder = phoneFolder();
        roll = cameraRoll(RELEASE_1_PHOTOS.roll);
        layDownRelease1(folder.path, roll);
        await expect(launchUpdated({ signedOut: true, sqlite: stoppingAfter(stops) }).node).rejects.toThrow(/stopped/);
        const upgraded = ledgerOf(folder.path).includes(ALL_UPGRADES.at(-1)!);
        await expectWholeLibraryAtNextLaunch(rows, files);
        if (upgraded) break;
      }
      // The copy and two transactions.
      expect(stops).toBeGreaterThan(50);
    }, 60_000);

    it.each(["before", "after"])("shows every photo once after a stop right %s the files moved (PHOTOS-MOBSYNC-052)", async (when) => {
      const rows = allRows(folder.path);
      const files = storedFiles();
      const { directory } = roll.fs;
      let stopped = false;
      roll.fs.directory = (path) => {
        const dir = directory(path);
        return {
          ...dir,
          exists: dir.exists,
          uri: dir.uri,
          rename(name) {
            if (when === "after") dir.rename(name);
            // No later call reaches the files or the database, as in a process that ended.
            stopped = true;
            roll.fs.directory = () => {
              throw new Error("the phone stopped");
            };
            throw new Error("the phone stopped");
          },
        };
      };
      const phone = launchUpdated({ signedOut: true, sqlite: stoppingAt({ test: () => stopped }) });
      await expect(phone.node).rejects.toThrow(/stopped/);
      expect(allRows(folder.path)).toEqual(rows);

      roll.fs.directory = directory;
      await expectWholeLibraryAtNextLaunch(rows, files);
    });

    it("finds the files after a power cut that lost the folder's new name (PHOTOS-MOBSYNC-052)", async () => {
      const rows = allRows(folder.path);
      const files = storedFiles();
      await quit(await launchUpdated({ signedOut: true }).node);
      roll.fs.directory(NEW_FOLDER).rename("shared");
      await expectWholeLibraryAtNextLaunch(rows, files);
    });

    it("opens the library even when files left behind cannot move yet", async () => {
      await quit(await launchUpdated({ signedOut: true }).node);
      roll.files.set(`${OLD_FOLDER}/late`, new Uint8Array(1));
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const { file } = roll.fs;
      roll.fs.file = (path) => {
        if (path === `${NEW_FOLDER}/late`) throw new Error("no space left on device");
        return file(path);
      };
      const phone = await launchUpdated({ signedOut: true }).node;
      expect(await shownPhotos(phone)).toEqual(photoHashes(RELEASE_1_PHOTOS.all));
      await quit(phone);

      roll.fs.file = file;
      await launchUpdated({ signedOut: true }).node;
      expect(roll.files.has(`${NEW_FOLDER}/late`)).toBe(true);
    });
  });

  it("opens when one file cannot move, and moves that file once it can (PHOTOS-MOBSYNC-067)", async () => {
    const files = storedFiles();
    const stuck = Object.keys(files).find((key) => !key.endsWith(".meta.json"))!.replace("shared/", "common-data/");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { file, directory } = roll.fs;
    roll.fs.directory = (path) =>
      Object.defineProperty(directory(path), "rename", {
        value: () => {
          throw new Error("not permitted");
        },
      });
    roll.fs.file = (path) =>
      path === `/docs/objects/${stuck}`
        ? Object.defineProperty(file(path), "uri", {
            get: () => {
              throw new Error("I/O error");
            },
          })
        : file(path);

    const { [stuck]: missing, ...others } = renamedFiles(files);
    for (const launched of ["the upgrade's launch", "the next launch"]) {
      const phone = await launchUpdated({ signedOut: true }).node;
      expect(await shownPhotos(phone), launched).toEqual(photoHashes(RELEASE_1_PHOTOS.all));
      await quit(phone);
      expect(storedFiles(), launched).toEqual({ ...others, [stuck.replace("common-data/", "shared/")]: missing });
    }

    Object.assign(roll.fs, { file, directory });
    await expectEveryFileOpens(await launchUpdated({ signedOut: true }).node);
    expect(storedFiles()).toEqual(renamedFiles(files));
  });

  it("sends a preview that waited for the cloud, once its file can move (PHOTOS-MOBSYNC-067)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sent = fixtureFiles("library-release-1").cloud!.files;
    const db = new DatabaseSync(folder.path);
    const previews = db.prepare("SELECT id, content_hash, object_storage_key FROM shared_records WHERE parent_id IS NOT NULL").all();
    db.close();
    const waiting = (previews as { id: string; content_hash: string; object_storage_key: string }[]).find(
      (r) => !sent.includes(r.id) && roll.files.has(`/docs/objects/${r.object_storage_key}`),
    )!;
    const { directory } = roll.fs;
    breakStorage((entry) => {
      if (entry.uri.endsWith(waiting.object_storage_key)) fail(entry, "moveSync", "I/O error");
    });

    const phone = await launchUpdated().node;
    await seedRelease1Cloud(cloud, phone);
    roll.take(6);
    await importRoll(phone, roll);
    await phone.sync();
    await phone.uploads!.drain();
    // The file that waits holds back no photo taken after it.
    const before = await photosOnComputer(cloud);
    expect(before).toEqual(expect.arrayContaining(photoHashes([...RELEASE_1_PHOTOS.all, 6])));
    expect(before).not.toContain(waiting.content_hash);
    await quit(phone);

    roll.fs.directory = directory;
    const next = await launchUpdated().node;
    await next.sync();
    await next.uploads!.drain();
    expect(await photosOnComputer(cloud)).toContain(waiting.content_hash);
  });

  // One file that cannot move must not keep the library shut. These failures
  // stop every file, and the library would open without any preview.
  it.each<{ failure: string; breakIt: (entry: ExpoFile | ExpoDirectory) => void; full: boolean }>([
    {
      failure: "has no room for a new folder",
      breakIt: (entry) => {
        if (entry.uri.startsWith(NEW_FOLDER)) fail(entry, "create", "directory already exists or could not be created");
      },
      full: true,
    },
    {
      failure: "has no room for a file's new name",
      breakIt: (entry) => fail(entry, "moveSync", "ENOSPC (No space left on device)"),
      full: true,
    },
    {
      // Android then answers an empty list, and refuses to delete the folder.
      failure: "cannot read the old folder",
      breakIt: (entry) => {
        if (entry.uri !== OLD_FOLDER) return;
        Object.defineProperty(entry, "list", { value: () => [] });
        fail(entry, "delete", `failed to delete '${OLD_FOLDER}'`);
      },
      full: false,
    },
  ])("stays as it was while the phone $failure, and opens whole afterwards (PHOTOS-MOBSYNC-068)", async ({ breakIt, full }) => {
    const rows = allRows(folder.path);
    const files = storedFiles();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { directory } = roll.fs;
    breakStorage(breakIt);

    const refusal = await launchUpdated({ signedOut: true }).node.catch((err: unknown) => err);
    expect(String(refusal)).toMatch(/0002_common_data failed/);
    expect(await libraryProblemOf(refusal, async () => (full ? 0 : Number.MAX_SAFE_INTEGER))).toBe(
      full ? "full-for-upgrade" : "other",
    );
    expect(allRows(folder.path)).toEqual(rows);
    expect(Object.values(storedFiles()).sort()).toEqual(Object.values(files).sort());

    roll.fs.directory = directory;
    const phone = await launchUpdated({ signedOut: true }).node;
    await expectEveryFileOpens(phone);
    expect(storedFiles()).toEqual(renamedFiles(files));
  });

  describe("and its safety copy", () => {
    it("lands where the folder's name holds a quote", async () => {
      const rows = allRows(folder.path);
      const path = join(dirname(folder.path), "it's here", "local.sqlite");
      mkdirSync(dirname(path));
      layDownLibrary(path, "library-release-1");
      const copies = createUpgradeCopies({
        fs: diskExpoFs,
        databasePath: `file://${path}`,
        freeBytes: () => Number.MAX_SAFE_INTEGER,
      });
      await launch({ databasePath: `file://${path}`, more: { migrate: { copies } } });
      expect(allRows(`${path}.before-0002_common_data`)).toEqual(rows);
    });

    it("replaces one that the phone stopped writing, so the copy kept is whole", async () => {
      const rows = allRows(folder.path);
      writeFileSync(`${copyPath()}.partial`, new Uint8Array(5000).fill(7));
      writeFileSync(copyPath(), new Uint8Array(5000).fill(7));
      await launchUpdated().node;
      expect(allRows(copyPath())).toEqual(rows);
      expect(existsSync(`${copyPath()}.partial`)).toBe(false);
    });

    it("is the only one, also when the phone stopped between the platform's upgrade and the phone's own", async () => {
      const rows = allRows(folder.path);
      const stopped = launchUpdated({ sqlite: stoppingAt(/"device_media_aliases"/) });
      await expect(stopped.node).rejects.toThrow(/stopped/);
      const phone = await launchUpdated().node;
      expect(resultOf(phone)?.ran).toEqual(["photos-mobile/0001"]);
      expect(resultOf(phone)?.backups).toEqual([]);
      expect(allRows(copyPath())).toEqual(rows);
    });

    it("changes nothing on a phone too full for it, and opens once there is room (PHOTOS-MOBSYNC-057)", async () => {
      const rows = allRows(folder.path);
      const files = storedFiles();
      let free = 1_000_000;
      const full = launchUpdated({ freeBytes: () => free });
      await expect(full.node).rejects.toThrow(PhoneFullError);
      expect(allRows(folder.path)).toEqual(rows);
      expect(storedFiles()).toEqual(files);
      expect(existsSync(copyPath())).toBe(false);

      free = Number.MAX_SAFE_INTEGER;
      const phone = await launchUpdated({ freeBytes: () => free }).node;
      expect(await shownPhotos(phone)).toEqual(photoHashes(RELEASE_1_PHOTOS.all));
    });

    describe("that the member goes on without", () => {
      const tooFull = { freeBytes: () => 1_000_000, signedOut: true };

      it("leaves the upgrade whole and makes no copy (PHOTOS-MOBSYNC-065)", async () => {
        const rows = allRows(folder.path);
        const files = storedFiles();
        await expect(launchUpdated(tooFull).node).rejects.toThrow(PhoneFullError);

        const phone = await launchUpdated({ ...tooFull, withoutCopy: true }).node;
        expect(resultOf(phone)?.ran).toEqual(ALL_UPGRADES.slice(1));
        expect(resultOf(phone)?.backups).toEqual([]);
        expect(await shownPhotos(phone)).toEqual(photoHashes(RELEASE_1_PHOTOS.all));
        await expectEveryFileOpens(phone);
        await quit(phone);
        expect(allRows(folder.path)).toEqual(renamed(rows));
        expect(storedFiles()).toEqual(renamedFiles(files));
        expect(readdirSync(dirname(folder.path)).filter((name) => name.includes(".before-"))).toEqual([]);
      });

      it("leaves the library as it was when the upgrade has no room either, and asks again (PHOTOS-MOBSYNC-066)", async () => {
        // A library large enough that its longer keys need more pages.
        const db = new DatabaseSync(folder.path);
        db.exec("BEGIN; CREATE TEMP TABLE extra AS SELECT * FROM resident_keys LIMIT 1");
        for (let i = 0; i < 2000; i += 1) {
          db.exec(`UPDATE extra SET object_storage_key = 'shared/more/${i}'; INSERT INTO resident_keys SELECT * FROM extra`);
        }
        db.exec("COMMIT");
        db.close();
        const rows = allRows(folder.path);
        const files = storedFiles();
        const refusal = await launchUpdated({ ...tooFull, withoutCopy: true, sqlite: noRoomToGrow }).node.catch((err) => err);
        expect(String(refusal)).toMatch(/0002_common_data failed: .*full/);
        expect(await libraryProblemOf(refusal, async () => 1_000_000)).toBe("full-for-upgrade");
        expect(allRows(folder.path)).toEqual(rows);

        // The choice held for that try alone.
        await expect(launchUpdated(tooFull).node).rejects.toThrow(PhoneFullError);
        const phone = await launchUpdated({ signedOut: true }).node;
        expect(await shownPhotos(phone)).toEqual(photoHashes(RELEASE_1_PHOTOS.all));
        await quit(phone);
        expect(storedFiles()).toEqual(renamedFiles(files));
      });

      it("keeps a copy from an earlier launch until a later one, and drops an unfinished one", async () => {
        const rows = allRows(folder.path);
        await expect(launchUpdated({ signedOut: true, sqlite: stoppingAt(/RENAME TO/) }).node).rejects.toThrow(/stopped/);
        writeFileSync(`${copyPath()}.partial`, new Uint8Array(5000));
        const { node, copies } = launchUpdated({ ...tooFull, withoutCopy: true });
        await quit(await node);
        copies.removeEarlier();
        expect(allRows(copyPath())).toEqual(rows);
        expect(existsSync(`${copyPath()}.partial`)).toBe(false);

        const next = launchUpdated({ signedOut: true });
        await next.node;
        next.copies.removeEarlier();
        expect(existsSync(copyPath())).toBe(false);
      });

      it("skips no other check", async () => {
        const db = new DatabaseSync(folder.path);
        db.exec(
          "INSERT INTO platform_schema_migrations (id, kind, started_at, finished_at, build) " +
            "VALUES ('0009_later', 'breaking', '2027-01-01', '2027-01-01', 'photos-mobile 9.0.0')",
        );
        db.close();
        const rows = allRows(folder.path);
        await expect(launchUpdated({ signedOut: true, withoutCopy: true }).node).rejects.toMatchObject({ code: "AHEAD_BREAKING" });
        expect(allRows(folder.path)).toEqual(rows);
      });
    });

    it("takes no more room after a stop than before it", async () => {
      const size = (path: string) => diskExpoFs.file(`file://${path}`).size ?? 0;
      const room = 2 * size(folder.path) + UPGRADE_HEADROOM_BYTES;
      // What the copy writes is gone from the free space.
      const freeBytes = () => room - size(copyPath()) - size(`${copyPath()}.partial`);
      await expect(launchUpdated({ freeBytes, sqlite: stoppingAt(/RENAME TO/) }).node).rejects.toThrow(/stopped/);
      expect(existsSync(copyPath())).toBe(true);
      expect(await shownPhotos(await launchUpdated({ freeBytes }).node)).toEqual(photoHashes(RELEASE_1_PHOTOS.all));
    });
  });

  it("waits for the cloud's update, takes in photos meanwhile, and sends everything afterwards (PHOTOS-MOBSYNC-055)", async () => {
    cloud.state.health.version = 1;
    const phone = await launchUpdated().node;
    await phone.syncVersion!.check();
    expect(phone.syncVersion!.state()).toMatchObject({ open: false, update: "cloud" });
    roll.take(6);
    await importRoll(phone, roll);
    expect(await phone.sync()).toBeNull();
    await phone.uploads!.start();
    expect(await shownPhotos(phone)).toEqual(photoHashes([...RELEASE_1_PHOTOS.all, 6]));
    expect(cloud.state.requests).toBe(0);

    await seedRelease1Cloud(cloud, phone);
    cloud.state.health.version = 2;
    await phone.sync({ trigger: "button" });
    await phone.uploads!.drain();
    const everything = (await phone.databaseAdapter.query({ limit: 1000 })).records.map((r) => r.contentHash!).sort();
    expect(await photosOnComputer(cloud)).toEqual(everything);
    for (const key of (await cloud.storage.list("")).keys) expect(key).toMatch(new RegExp(`^common-data/${PHONE_USER}/`));
  });
});

describe("a library whose member never signed in", () => {
  beforeEach(() => {
    roll = cameraRoll(UNSIGNED_PHOTOS);
    layDownRelease1(folder.path, roll, "library-release-1-local");
  });

  it("shows every photo once after the first sign-in, and sends them all (PHOTOS-MOBSYNC-061)", async () => {
    const updated = await launch({ cloud: undefined });
    expect(await shownPhotos(updated)).toEqual(photoHashes(UNSIGNED_PHOTOS));
    await expectEveryFileOpens(updated);
    await quit(updated);

    const signedIn = await launch();
    await signedIn.sync();
    await signedIn.uploads!.drain();
    expect(await shownPhotos(signedIn)).toEqual(photoHashes(UNSIGNED_PHOTOS));
    await expectEveryFileOpens(signedIn);
    expect(await photosOnComputer(cloud)).toEqual(expect.arrayContaining(photoHashes(UNSIGNED_PHOTOS)));
    expect(Object.keys(storedFiles())).toEqual(
      Object.keys(fixtureFiles("library-release-1-local").files).map((key) =>
        key.replace("shared/local/", `common-data/${PHONE_USER}/`),
      ),
    );
    await quit(signedIn);
    expect(JSON.stringify(allRows(folder.path))).not.toMatch(/shared\/|common-data\/local\//);
  });

  // Android 12 and older have no folder for SQLite's temporary files, and this
  // machine has `/tmp`. So the test reads, at each statement that can want such
  // a file, that SQLite would keep it in memory.
  it("needs no folder for temporary files to upgrade, copy and sign in (PHOTOS-MOBSYNC-069)", async () => {
    const kinds = { copy: /^VACUUM INTO/i, index: /^CREATE (UNIQUE )?INDEX/i, keys: /^UPDATE/i };
    const ran = new Set<string>();
    const watching: OpSqliteModule = {
      open(options) {
        const connection = fileOpSqlite.open(options);
        return {
          executeSync(query, params) {
            for (const [kind, pattern] of Object.entries(kinds)) {
              if (!pattern.test(query)) continue;
              ran.add(kind);
              expect(connection.executeSync("PRAGMA temp_store").rows, query).toEqual([{ temp_store: 2 }]);
            }
            return connection.executeSync(query, params);
          },
          close: () => connection.close(),
        };
      },
    };
    const copies = createUpgradeCopies({ fs: diskExpoFs, databasePath: folder.uri, freeBytes: () => null });
    const phone = await launch({ more: { migrate: { copies }, sqliteDriver: createOpSqliteDriver(watching) } });
    expect([...ran].sort()).toEqual(Object.keys(kinds).sort());
    await phone.sync();
    await phone.uploads!.drain();
    expect(await shownPhotos(phone)).toEqual(photoHashes(UNSIGNED_PHOTOS));
    expect(await photosOnComputer(cloud)).toEqual(expect.arrayContaining(photoHashes(UNSIGNED_PHOTOS)));
  });

  it("upgrades and signs in within one launch", async () => {
    const phone = await launch();
    await phone.sync();
    await phone.uploads!.drain();
    await expectEveryFileOpens(phone);
    expect(await photosOnComputer(cloud)).toEqual(expect.arrayContaining(photoHashes(UNSIGNED_PHOTOS)));
  });
});
