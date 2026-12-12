/** Why a library did not open, as the screen words it (STA-295). */
import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { MigrationError } from "@starkeep/storage-adapter";
import { migrateLocalStore } from "@starkeep/storage-sqlite";
import { PhoneFullError } from "../src/db/upgrade-copy";
import { FULL_PHONE_BYTES, libraryProblemOf, libraryProblemText } from "../src/library-problem";

const roomy = async () => 50_000_000_000;
/** For an error that names its own cause, so nobody asks the phone. */
const notAsked = async (): Promise<number> => {
  throw new Error("asked for the free space");
};

describe("libraryProblemOf", () => {
  it.each([
    new PhoneFullError(100, 1),
    new MigrationError("FAILED", "Upgrade 0002_common_data failed: database or disk is full.", "0002_common_data"),
    new MigrationError("FAILED", "Upgrade photos-mobile/0001 failed.", "photos-mobile/0001", { cause: new Error("ENOSPC") }),
  ])("tells a phone without room for an upgrade that copies the library first: %s", async (error) => {
    expect(await libraryProblemOf(error, notAsked)).toBe("full-for-upgrade");
  });

  it("asks the phone when such an upgrade failed without a cause", async () => {
    const error = new MigrationError("FAILED", "Upgrade 0002_common_data failed: disk I/O error.", "0002_common_data");
    expect(await libraryProblemOf(error, async () => 0)).toBe("full-for-upgrade");
    expect(await libraryProblemOf(error, roomy)).toBe("other");
  });

  it.each([
    // What op-sqlite throws, bare and inside the runner's own message.
    new Error("[op-sqlite] statement execution error: database or disk is full"),
    new MigrationError("FAILED", "Upgrade 0001_baseline failed: [op-sqlite] sqlite query error: database or disk is full.", "0001_baseline"),
    new MigrationError("FAILED", "Upgrade 0002_names failed.", "0002_names", { cause: new Error("database or disk is full") }),
    new Error("java.io.IOException: write failed: ENOSPC (No space left on device)"),
  ])("reads a full disk as full: %s", async (error) => {
    expect(await libraryProblemOf(error, notAsked)).toBe("full");
  });

  it("reads a library that a newer Photos upgraded as one that needs an update", async () => {
    // The runner's own refusal, not a hand-made error.
    const db = new DatabaseSync(":memory:");
    migrateLocalStore(db);
    db.exec(
      "INSERT INTO platform_schema_migrations (id, kind, started_at, finished_at, build) " +
        "VALUES ('0009_later', 'breaking', '2027-01-01', '2027-01-01', 'photos-mobile 9.0.0')",
    );
    let refusal: unknown;
    try {
      migrateLocalStore(db);
    } catch (err) {
      refusal = err;
    }
    expect(refusal).toBeInstanceOf(MigrationError);
    // On a full phone too: more room would not help.
    expect(await libraryProblemOf(refusal, async () => 0)).toBe("update");
  });

  it.each([
    new MigrationError("UNKNOWN_LAYOUT", "The phone's library matches no known Starkeep layout. Nothing was changed."),
    new MigrationError("FAILED", "Upgrade 0002_names failed: no such column: name.", "0002_names"),
    new Error("database disk image is malformed"),
    "a thrown string",
    undefined,
  ])("reads anything else as a library that cannot open: %s", async (error) => {
    expect(await libraryProblemOf(error, roomy)).toBe("other");
  });

  it("asks the phone when SQLite words a full disk as a broken file", async () => {
    for (const message of ["unable to open database file", "disk I/O error"]) {
      const error = new Error(`[op-sqlite] statement execution error: ${message}`);
      expect(await libraryProblemOf(error, async () => 0)).toBe("full");
      expect(await libraryProblemOf(error, async () => FULL_PHONE_BYTES - 1)).toBe("full");
      expect(await libraryProblemOf(error, async () => FULL_PHONE_BYTES)).toBe("other");
    }
  });

  it("names no lack of space when the phone cannot say how much it has", async () => {
    expect(await libraryProblemOf(new Error("disk I/O error"), notAsked)).toBe("other");
  });
});

describe("libraryProblemText", () => {
  it("names what the person can do, and offers another try where one can help", () => {
    expect(libraryProblemText("full")).toEqual({ message: "Free up space on this phone.", retry: true });
    expect(libraryProblemText("update")).toEqual({ message: "Update Photos.", retry: false });
    expect(libraryProblemText("other")).toEqual({ message: "Photos cannot open your library.", retry: true });
  });
});
