/** Why a library did not open, as the screen words it (STA-295). */
import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { MigrationError } from "@starkeep/storage-adapter";
import { migrateLocalStore } from "@starkeep/storage-sqlite";
import { PhoneFullError } from "../src/db/upgrade-copy";
import { libraryProblemOf, libraryProblemText } from "../src/library-problem";

describe("libraryProblemOf", () => {
  it("reads a phone without room for an upgrade as full", () => {
    expect(libraryProblemOf(new PhoneFullError(100, 1))).toBe("full");
  });

  it.each([
    // What op-sqlite throws, bare and inside the runner's own message.
    new Error("[op-sqlite] statement execution error: database or disk is full"),
    new MigrationError("FAILED", "Upgrade 0001_baseline failed: [op-sqlite] sqlite query error: database or disk is full.", "0001_baseline"),
    new MigrationError("FAILED", "Upgrade 0002_names failed.", "0002_names", { cause: new Error("database or disk is full") }),
    new Error("java.io.IOException: write failed: ENOSPC (No space left on device)"),
  ])("reads a full disk as full: %s", (error) => {
    expect(libraryProblemOf(error)).toBe("full");
  });

  it("reads a library that a newer Photos upgraded as one that needs an update", () => {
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
    expect(libraryProblemOf(refusal)).toBe("update");
  });

  it.each([
    new MigrationError("UNKNOWN_LAYOUT", "The phone's library matches no known Starkeep layout. Nothing was changed."),
    new MigrationError("FAILED", "Upgrade 0002_names failed: no such column: name.", "0002_names"),
    new Error("database disk image is malformed"),
    "a thrown string",
    undefined,
  ])("reads anything else as a library that cannot open: %s", (error) => {
    expect(libraryProblemOf(error)).toBe("other");
  });
});

describe("libraryProblemText", () => {
  it("names what the person can do, and offers another try where one can help", () => {
    expect(libraryProblemText("full")).toEqual({ message: "Free up space on this phone.", retry: true });
    expect(libraryProblemText("update")).toEqual({ message: "Update Photos.", retry: false });
    expect(libraryProblemText("other")).toEqual({ message: "Photos cannot open your library.", retry: true });
  });
});
