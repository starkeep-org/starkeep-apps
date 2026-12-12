/**
 * The copy of the phone's library that an upgrade makes first (STA-295), over
 * an in-memory file system. `library-upgrade.test.ts` runs the same module
 * over real files, through the real upgrade.
 */
import { describe, expect, it } from "vitest";
import { createUpgradeCopies, PhoneFullError, UPGRADE_HEADROOM_BYTES } from "../src/db/upgrade-copy";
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

describe("where the copy goes", () => {
  it("sits beside the database, as the plain path SQLite takes", () => {
    expect(phone().copies().backupPath("0002_names")).toBe(plain(`${DB}.before-0002_names`));
  });

  it("names an app's upgrade without a slash, which would name a missing folder", () => {
    expect(phone().copies().backupPath("photos-mobile/0001")).toBe(plain(`${DB}.before-photos-mobile-0001`));
  });

  it("removes what a stopped upgrade left at that path, its journal included", () => {
    const { files, copies } = phone();
    files.set(`${DB}.before-0002_names`, new Uint8Array(10));
    files.set(`${DB}.before-0002_names-journal`, new Uint8Array(10));
    copies().backupPath("0002_names");
    expect([...files.keys()]).toEqual([DB]);
  });
});

describe("the room an upgrade needs", () => {
  // The copy takes the database's size, and the upgrade writes as much again.
  const needed = 2 * (1000 + 500) + UPGRADE_HEADROOM_BYTES;

  it("goes ahead with exactly enough, counting what the database has not merged yet", () => {
    expect(phone({ walBytes: 500, free: () => needed }).copies().backupPath("0002_names")).toContain("before-");
  });

  it("refuses with one byte less", () => {
    expect(() => phone({ walBytes: 500, free: () => needed - 1 }).copies().backupPath("0002_names")).toThrow(
      PhoneFullError,
    );
  });

  it("counts the room that an earlier copy gives back", () => {
    const { files, copies } = phone({
      free: () => (files.has(`${DB}.before-0002_names`) ? 0 : needed),
      walBytes: 500,
    });
    files.set(`${DB}.before-0002_names`, new Uint8Array(10));
    expect(copies().backupPath("0002_names")).toContain("before-");
  });

  it.each([null, Number.NaN])("goes ahead when the phone answers %s, because SQLite reports a full disk itself", (free) => {
    expect(phone({ free: () => free }).copies().backupPath("0002_names")).toContain("before-");
  });
});

describe("when the copy goes", () => {
  it("keeps a copy this run made, and removes it in a later run", () => {
    const { files, copies } = phone();
    const thisRun = copies();
    thisRun.backupPath("0002_names");
    files.set(`${DB}.before-0002_names`, new Uint8Array(10));
    thisRun.removeEarlier();
    expect(files.has(`${DB}.before-0002_names`)).toBe(true);

    copies().removeEarlier();
    expect([...files.keys()]).toEqual([DB]);
  });

  it("removes nothing but copies", () => {
    const { files, copies } = phone({ walBytes: 10 });
    files.set(DB.replace("local.sqlite", "node.json"), new Uint8Array(1));
    files.set(DB.replace("local.sqlite", "objects/shared/a"), new Uint8Array(1));
    const before = [...files.keys()];
    copies().removeEarlier();
    expect([...files.keys()]).toEqual(before);
  });
});
