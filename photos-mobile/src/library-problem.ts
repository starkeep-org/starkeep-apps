/**
 * Why the phone's library did not open, as far as the person can act on it.
 *
 * The screen shows the problem in place of the grid, because a failure left on
 * "Loading…" reads as a wait. The error itself goes to the device log.
 */
import { PhoneFullError } from "./db/upgrade-copy";

/**
 * - `full`: the phone has no room to open or upgrade the library.
 * - `update`: a newer Photos upgraded the library, and this one cannot read it.
 * - `other`: anything else.
 */
export type LibraryProblem = "full" | "update" | "other";

/** SQLite's own words for a full disk, and the file system's. */
const FULL = /database or disk is full|ENOSPC|no space left/i;

/**
 * Below this much free space, the phone counts as full when an error names no
 * cause. Opening the library writes under 1 MB, however many photos it holds,
 * and SQLite's log can grow to about 4 MB before it folds into the database.
 */
export const FULL_PHONE_BYTES = 10 * 1024 * 1024;

/**
 * `freeBytes` answers how much this app may still write. It is asked only for
 * an error that names no cause: SQLite words a disk without a free byte as
 * "unable to open database file" or "disk I/O error", as it words a damaged
 * file. A wrong guess costs nothing, because the person can try again either
 * way, and the answer changes once there is room.
 */
export async function libraryProblemOf(
  error: unknown,
  freeBytes: () => Promise<number>,
): Promise<LibraryProblem> {
  if (error instanceof PhoneFullError) return "full";
  if ((error as { code?: unknown } | null | undefined)?.code === "AHEAD_BREAKING") return "update";
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (FULL.test(cause.message)) return "full";
  }
  try {
    return (await freeBytes()) < FULL_PHONE_BYTES ? "full" : "other";
  } catch {
    return "other";
  }
}

/** What the screen says, and whether trying again can help. */
export function libraryProblemText(problem: LibraryProblem): { readonly message: string; readonly retry: boolean } {
  switch (problem) {
    case "full":
      return { message: "Free up space on this phone.", retry: true };
    case "update":
      return { message: "Update Photos.", retry: false };
    case "other":
      return { message: "Photos cannot open your library.", retry: true };
  }
}
