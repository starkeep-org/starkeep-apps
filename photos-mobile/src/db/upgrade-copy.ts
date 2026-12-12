/**
 * The copy of the phone's library that Photos makes before an upgrade that
 * renames or moves stored data.
 *
 * The upgrade itself finishes whole or not at all, so the copy guards against
 * one thing: an upgrade that finishes and turns out to be wrong. It holds the
 * database alone. The photos stay in the camera roll, which no upgrade touches.
 *
 * The platform's migration runner decides when to copy, runs SQLite's
 * `VACUUM INTO`, and gives the copy its name once it is whole. This module
 * answers where the copy goes, whether the phone has room for it, and when it
 * can go.
 */
import type { StoreCopies } from "@starkeep/storage-sqlite";
import type { ExpoFileSystem } from "../storage/expo-object-storage";

/** Room an upgrade needs beyond the copy and its own writes. */
export const UPGRADE_HEADROOM_BYTES = 50 * 1024 * 1024;

/** The phone has too little room to upgrade its library. Nothing was changed. */
export class PhoneFullError extends Error {
  constructor(
    readonly neededBytes: number,
    readonly freeBytes: number,
  ) {
    super(`The library's upgrade needs ${neededBytes} bytes, and the phone has ${freeBytes} free.`);
    this.name = "PhoneFullError";
  }
}

/** Every path is the plain one that SQLite takes, without `file://`. */
export interface UpgradeCopies extends StoreCopies {
  /**
   * Where the copy before `migrationId` goes, or null when a copy from before
   * an earlier upgrade of the same launch holds the library already. Throws
   * {@link PhoneFullError}, before any change, when the phone lacks the room.
   */
  path(migrationId: string): string | null;
  /**
   * For one try that the person lets go on without a copy: no upgrade of that
   * try makes one or checks the room for it. A finished copy from before
   * stays, also through this run's {@link removeEarlier}.
   */
  skipped(): StoreCopies;
  /**
   * Delete the copies that earlier runs of the app made, once the person has
   * seen their library. A copy that this run made stays, because this run's
   * library is the first one read through the upgrade.
   */
  removeEarlier(): void;
}

export function createUpgradeCopies(options: {
  readonly fs: ExpoFileSystem;
  /** The database, as a `file://` URI. */
  readonly databasePath: string;
  /** The phone's free space, or null when it cannot say. */
  readonly freeBytes: () => number | null;
}): UpgradeCopies {
  const { fs, databasePath } = options;
  const folder = databasePath.slice(0, databasePath.lastIndexOf("/"));
  const copyPrefix = `${databasePath}.before-`;
  const PARTIAL = ".partial";
  /** The finished copies of this run. */
  const madeHere = new Set<string>();
  /** Finished copies of earlier runs that this run keeps. */
  const keptHere = new Set<string>();

  const plain = (uri: string): string => uri.replace(/^file:\/\//, "");
  const uriOf = (path: string): string => `file://${path}`;
  const removeUri = (uri: string): void => {
    const file = fs.file(uri);
    if (file.exists) file.delete();
  };
  const sizeOf = (uri: string): number => fs.file(uri).size ?? 0;
  /** What a stopped run can leave of the copy at `uri`, and the copy itself. */
  const filesOf = (uri: string): string[] => [uri, `${uri}${PARTIAL}`, `${uri}${PARTIAL}-journal`];
  /** Every file of every copy in the database's folder. */
  const onDisk = (): string[] =>
    fs
      .directory(folder)
      .list()
      .map((entry) => `${folder}/${entry.uri.replace(/\/$/, "").split("/").pop()!}`)
      .filter((uri) => uri.startsWith(copyPrefix));

  /**
   * Whether a copy of the library from before `migrationId` exists that a later
   * one would only repeat. The app's own upgrades (`<app>/NNNN`) run right
   * behind the platform's, so one that a stopped launch left over still finds
   * the platform's copy, which the first launch that shows the library deletes.
   */
  function copiedBefore(migrationId: string, uri: string): boolean {
    const copies = migrationId.includes("/") ? onDisk().filter((u) => !u.includes(PARTIAL)) : [...madeHere];
    return copies.some((copy) => copy !== uri);
  }

  const copies: UpgradeCopies = {
    path(migrationId) {
      // A slash would name a folder.
      const uri = `${copyPrefix}${migrationId.replaceAll("/", "-")}`;
      if (copiedBefore(migrationId, uri)) return null;

      // The copy is at most the database's size, and the upgrade can write
      // each page once more before SQLite merges it. `begin` gives back what
      // an earlier try of the same upgrade holds. Without that, a phone with
      // just enough room would be refused after a stop.
      const needed = 2 * (sizeOf(databasePath) + sizeOf(`${databasePath}-wal`)) + UPGRADE_HEADROOM_BYTES;
      const free = options.freeBytes();
      const held = filesOf(uri).reduce((bytes, file) => bytes + sizeOf(file), 0);
      // An unknown amount is no reason to hold the library back: SQLite
      // reports a full disk itself, and the upgrade then rolls back.
      if (free !== null && free + held < needed) throw new PhoneFullError(needed, free);
      return plain(uri);
    },

    // One process opens the phone's library, so one name is enough. The runner
    // asks only while the upgrade has not finished, so the database still holds
    // everything that an earlier copy held.
    begin(path) {
      for (const uri of filesOf(uriOf(path))) removeUri(uri);
      return `${path}${PARTIAL}`;
    },

    remove: (path) => removeUri(uriOf(path)),

    rename(from, to) {
      fs.file(uriOf(from)).moveSync(fs.file(uriOf(to)), { overwrite: true });
      madeHere.add(uriOf(to));
    },

    skipped: () => ({
      ...copies,
      path() {
        for (const uri of onDisk()) {
          // An unfinished copy holds room that the upgrade needs.
          if (uri.includes(PARTIAL)) removeUri(uri);
          else keptHere.add(uri);
        }
        return null;
      },
    }),

    removeEarlier() {
      for (const uri of onDisk()) if (!madeHere.has(uri) && !keptHere.has(uri)) removeUri(uri);
    },
  };
  return copies;
}
