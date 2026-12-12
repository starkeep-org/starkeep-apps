/**
 * The copy of the phone's library that Photos makes before an upgrade that
 * renames or moves stored data.
 *
 * The upgrade itself finishes whole or not at all, so the copy guards against
 * one thing: an upgrade that finishes and turns out to be wrong. It holds the
 * database alone. The photos stay in the camera roll, which no upgrade touches.
 *
 * The platform's migration runner decides when to copy and runs SQLite's
 * `VACUUM INTO`. This module answers where the copy goes, whether the phone
 * has room for it, and when it can go.
 */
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

export interface UpgradeCopies {
  /**
   * Where the runner copies the database before `migrationId`, as the plain
   * path SQLite takes. Throws {@link PhoneFullError}, before any change, when
   * the phone lacks the room.
   */
  backupPath(migrationId: string): string;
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
  const prefix = `${databasePath}.before-`;
  const madeHere = new Set<string>();

  const remove = (uri: string): void => {
    const file = fs.file(uri);
    if (file.exists) file.delete();
  };
  const sizeOf = (uri: string): number => fs.file(uri).size ?? 0;

  return {
    backupPath(migrationId) {
      // An app's own upgrade is `<app>/NNNN`, and a slash would name a folder.
      const uri = `${prefix}${migrationId.replaceAll("/", "-")}`;
      // A run that stopped while it copied left a damaged file, which the
      // runner would keep as the copy. The runner asks only for an upgrade
      // that has not finished, so the database still holds everything the old
      // file held. The journal goes too, or SQLite would replay it.
      remove(uri);
      remove(`${uri}-journal`);

      // The copy is at most the database's size, and the upgrade can write
      // each page once more before SQLite merges it.
      const needed = 2 * (sizeOf(databasePath) + sizeOf(`${databasePath}-wal`)) + UPGRADE_HEADROOM_BYTES;
      const free = options.freeBytes();
      // An unknown amount is no reason to hold the library back: SQLite
      // reports a full disk itself, and the upgrade then rolls back.
      if (free !== null && free < needed) throw new PhoneFullError(needed, free);

      madeHere.add(uri);
      return uri.replace(/^file:\/\//, "");
    },

    removeEarlier() {
      const folder = databasePath.slice(0, databasePath.lastIndexOf("/"));
      const copyName = prefix.slice(folder.length + 1);
      for (const entry of fs.directory(folder).list()) {
        const name = entry.uri.replace(/\/$/, "").split("/").pop()!;
        const uri = `${folder}/${name}`;
        if (name.startsWith(copyName) && !madeHere.has(uri)) remove(uri);
      }
    },
  };
}
