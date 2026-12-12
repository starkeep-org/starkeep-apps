/**
 * The upgrades of the phone's own tables, which run after the platform's in the
 * same launch. The platform's ledger records them under `photos-mobile/`.
 *
 * A released upgrade never changes, so each one spells its names as literals.
 */
import { defineMigration, type Migration } from "@starkeep/storage-adapter";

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

/**
 * Move files that the platform's upgrade left under the old name.
 *
 * The upgrade renames the folder before its transaction commits, but Android
 * writes the two to the disk apart. A power cut can keep the commit and lose
 * the rename, and the upgrade then never runs again.
 */
export function moveFilesLeftBehind(storage: { movePrefix(from: string, to: string): number }): void {
  try {
    const moved = storage.movePrefix(OLD_PREFIX, NEW_PREFIX);
    if (moved > 0) console.log(`[library] moved ${moved} files that an upgrade left behind`);
  } catch (err) {
    // The next launch tries again. The library opens without these files, as
    // it does without any file that waits in the cloud.
    console.warn(`[library] could not move the files that an upgrade left behind: ${String(err)}`);
  }
}
