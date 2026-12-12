/**
 * The upgrades of the phone's own tables, which run after the platform's in the
 * same launch. The platform's ledger records them under `photos-mobile/`.
 *
 * A released upgrade never changes, so each one spells its names as literals.
 */
import { defineMigration, type Migration } from "@starkeep/storage-adapter";
import { FilesLeftError } from "../storage/expo-object-storage";

/** The folder, and the start of every file key, before the common data layout. */
const OLD_PREFIX = "shared/";
const NEW_PREFIX = "common-data/";

const rewriteKeys = (table: string, column: string, key: string) =>
  ({ kind: "rewriteKeyPrefix", table, column, key, from: OLD_PREFIX, to: NEW_PREFIX }) as const;

export const PHONE_MIGRATIONS: readonly Migration[] = [
  defineMigration({
    id: "photos-mobile/0001",
    pendingChanges: "carried",
    steps: [
      rewriteKeys("device_media_aliases", "object_storage_key", "object_storage_key"),
      rewriteKeys("motion_photo_index", "object_storage_key", "object_storage_key"),
      // Where each sweep over the library stopped. Every key changes the same
      // way, so the sweep goes on from the same file.
      rewriteKeys("acquisition_scan_cursor", "cursor", "id"),
      rewriteKeys("rendition_derivation_cursor", "cursor", "id"),
      rewriteKeys("full_derivation_cursor", "cursor", "id"),
    ],
  }),
];

interface Mover {
  movePrefix(from: string, to: string): boolean;
}

/**
 * `storage` for the platform's upgrade, which single files that cannot move do
 * not stop. The upgrade would otherwise fail at every launch, and one preview
 * would keep the whole library shut. The library opens without such a file, as
 * it does without any file that waits in the cloud, and
 * {@link moveFilesLeftBehind} tries again at every launch.
 *
 * A phone that is full, or that cannot read the folder, still stops the
 * upgrade: the library would open without any of its files.
 */
export function movingWhatItCan(storage: Mover): Mover {
  return {
    movePrefix(from, to) {
      try {
        return storage.movePrefix(from, to);
      } catch (err) {
        if (!(err instanceof FilesLeftError)) throw err;
        console.warn(`[library] ${err.message}`);
        return false;
      }
    },
  };
}

/**
 * Move files that the platform's upgrade left under the old name.
 *
 * The upgrade goes on without a file that cannot move. It also renames the
 * folder before its transaction commits, but Android writes the two to the
 * disk apart. A power cut can keep the commit and lose the rename, and the
 * upgrade then never runs again.
 */
export function moveFilesLeftBehind(storage: Mover): void {
  try {
    if (storage.movePrefix(OLD_PREFIX, NEW_PREFIX)) console.log("[library] moved the files that an upgrade left behind");
  } catch (err) {
    // The next launch tries again. The upgrade is done, so nothing is left to stop.
    console.warn(`[library] could not move the files that an upgrade left behind: ${String(err)}`);
  }
}
