/**
 * The copy of the phone's library that an upgrade makes first (STA-295), over
 * an in-memory file system. `library-upgrade.test.ts` runs the same module
 * over real files, through the real upgrade.
 */
import { describe, expect, it } from "vitest";
import { createUpgradeCopies, PhoneFullError, UPGRADE_HEADROOM_BYTES, type UpgradeCopies } from "../src/db/upgrade-copy";
import { fakeExpoFs } from "./helpers/fake-expo-fs";

const DB = "file:///data/user/0/app/files/starkeep/local.sqlite";
const plain = (uri: string) => uri.replace("file://", "");

function phone(options: { free?: () => number | null; databaseBytes?: number; walBytes?: number } = {}) {
  const harness = fakeExpoFs();
  harness.files.set(DB, new Uint8Array(options.databaseBytes ?? 1000));
  if (options.walBytes) harness.files.set(`${DB}-wal`, new Uint8Array(options.walBytes));
  const copies = () =>
    createUpgradeCopies({
      fs: harness.fs,
      databasePath: DB,
      freeBytes: options.free ?? (() => Number.MAX_SAFE_INTEGER),
    });
  return { ...harness, copies };
}

const ID = "0002_names";
const COPY = `${DB}.before-${ID}`;

/** The runner's copy of the database before `id`, as `VACUUM INTO` and a rename write it. */
function copy(copies: UpgradeCopies, files: Map<string, Uint8Array>, id = ID): string | null {
  const path = copies.path(id);
  if (path === null) return null;
  const partial = copies.begin(path);
  files.set(`file://${partial}`, new Uint8Array(1000));
  copies.rename(partial, path);
  return path;
}

describe("where the copy goes", () => {
  it("sits beside the database, as the plain path SQLite takes", () => {
    expect(phone().copies().path(ID)).toBe(plain(COPY));
  });

  it("names an app's upgrade without a slash, which would name a missing folder", () => {
    expect(phone().copies().path("photos-mobile/0001")).toBe(plain(`${DB}.before-photos-mobile-0001`));
  });

  it("grows under another name, after what a stopped upgrade left is gone, its journal included", () => {
    const { files, copies } = phone();
    for (const left of [COPY, `${COPY}.partial`, `${COPY}.partial-journal`]) files.set(left, new Uint8Array(10));
    const made = copies();
    const partial = made.begin(made.path(ID)!);
    expect([...files.keys()]).toEqual([DB]);
    expect(partial).toBe(plain(`${COPY}.partial`));
  });

  it("removes a copy that failed, or none", () => {
    const { files, copies } = phone();
    files.set(`${COPY}.partial`, new Uint8Array(10));
    copies().remove(plain(`${COPY}.partial`));
    copies().remove(plain(`${COPY}.partial`));
    expect([...files.keys()]).toEqual([DB]);
  });
});

describe("upgrades that run one after another", () => {
  it("share the copy from before the first", () => {
    const { files, copies } = phone();
    const run = copies();
    expect(copy(run, files)).not.toBeNull();
    expect(run.path("0003_more")).toBeNull();
    expect(run.path("photos-mobile/0001")).toBeNull();
  });

  it("make a new copy when the same upgrade tries again", () => {
    const { files, copies } = phone();
    const run = copies();
    copy(run, files);
    expect(copy(run, files)).toBe(plain(COPY));
  });

  it("copy again in a later run, except before the app's own, which follows the platform's", () => {
    const { files, copies } = phone();
    copy(copies(), files);
    expect(copies().path("0003_more")).toBe(plain(`${DB}.before-0003_more`));
    expect(copies().path("photos-mobile/0001")).toBeNull();
  });

  it("do not count an unfinished copy", () => {
    const { files, copies } = phone();
    files.set(`${COPY}.partial`, new Uint8Array(10));
    expect(copies().path("photos-mobile/0001")).not.toBeNull();
  });
});

describe("the room an upgrade needs", () => {
  // The copy takes the database's size, and the upgrade writes as much again.
  const needed = 2 * (1000 + 500) + UPGRADE_HEADROOM_BYTES;

  it("goes ahead with exactly enough, counting what the database has not merged yet", () => {
    expect(phone({ walBytes: 500, free: () => needed }).copies().path(ID)).toContain("before-");
  });

  it("refuses with one byte less", () => {
    expect(() => phone({ walBytes: 500, free: () => needed - 1 }).copies().path(ID)).toThrow(PhoneFullError);
  });

  it("counts the room that an earlier try gives back", () => {
    const { files, copies } = phone({ free: () => needed - 30, walBytes: 500 });
    files.set(COPY, new Uint8Array(10));
    files.set(`${COPY}.partial`, new Uint8Array(19));
    expect(() => copies().path(ID)).toThrow(PhoneFullError);
    files.set(`${COPY}.partial-journal`, new Uint8Array(1));
    expect(copies().path(ID)).toContain("before-");
  });

  it.each([null, Number.NaN])("goes ahead when the phone answers %s, because SQLite reports a full disk itself", (free) => {
    expect(phone({ free: () => free }).copies().path(ID)).toContain("before-");
  });
});

describe("when the copy goes", () => {
  it("keeps a copy this run made, and removes it in a later run", () => {
    const { files, copies } = phone();
    const thisRun = copies();
    copy(thisRun, files);
    thisRun.removeEarlier();
    expect(files.has(COPY)).toBe(true);

    copies().removeEarlier();
    expect([...files.keys()]).toEqual([DB]);
  });

  it("removes nothing but copies, unfinished ones included", () => {
    const { files, copies } = phone({ walBytes: 10 });
    files.set(DB.replace("local.sqlite", "node.json"), new Uint8Array(1));
    files.set(DB.replace("local.sqlite", "objects/common-data/a"), new Uint8Array(1));
    const before = [...files.keys()];
    files.set(`${COPY}.partial`, new Uint8Array(1));
    copies().removeEarlier();
    expect([...files.keys()]).toEqual(before);
  });
});
