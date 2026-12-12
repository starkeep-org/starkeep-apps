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

export function libraryProblemOf(error: unknown): LibraryProblem {
  if (error instanceof PhoneFullError) return "full";
  if ((error as { code?: unknown } | null | undefined)?.code === "AHEAD_BREAKING") return "update";
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (FULL.test(cause.message)) return "full";
  }
  return "other";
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
