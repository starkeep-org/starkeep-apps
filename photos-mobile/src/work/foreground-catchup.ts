/**
 * Whether the app looks at the camera roll when it comes to the foreground. The
 * sync on a return is `open-app-sync.ts`'s, and has no part in this.
 *
 * ## Why this is a module and not a screen effect
 *
 * Opening the app is the strongest signal this app ever gets that a person
 * wants their library current. Without this pass a photograph taken thirty
 * seconds ago would enter the node when somebody tapped "Add photos from this
 * device", or when a background window fired up to fifteen minutes later.
 *
 * The rules for closing that gap are decisions rather than platform calls —
 * whether the permission is already held, whether the last pass was recent
 * enough to skip — so they live here and run in Node against fakes, like every other
 * decidable module in this app.
 */

/**
 * How long a completed pass suppresses the next one.
 *
 * **A minute, and the number is about how many `active` transitions one
 * intention produces rather than about how often a camera roll changes.**
 * Returning from the permission dialog, from the sign-in screen and from the
 * system share sheet each deliver an `active` transition, and so does every
 * glance at another app and back. Without a floor, one person doing one thing
 * starts three passes, each of which reads the media store.
 *
 * A minute is short enough that a photograph taken and then looked for arrives
 * on the second attempt, and long enough that the ordinary churn of app
 * switching costs nothing.
 */
export const CATCH_UP_MIN_INTERVAL_MS = 60_000;

/** Everything the decision depends on, gathered by the caller. */
export interface CatchUpState {
  readonly nodeReady: boolean;
  /**
   * The media permission is **already** granted.
   *
   * Read with `getPermissions`, never requested. The one request is the
   * first-open ask in `useForegroundWork`, and a catch-up that raised the
   * dialog again would ask on every return to the foreground.
   */
  readonly mediaPermissionGranted: boolean;
  /** When the last pass that actually ran finished, or null if none has. */
  readonly lastRunMs: number | null;
  readonly nowMs: number;
}

/**
 * Whether a foreground pass may import and repair right now.
 *
 * It may beside a running sync: a return to the app always starts one, and the
 * photographs this pass notices ship in the sync that waits behind it.
 */
export function mayCatchUp(state: CatchUpState): boolean {
  // Recent enough that this transition is almost certainly the same intention
  // as the last one. See CATCH_UP_MIN_INTERVAL_MS.
  const recent = state.lastRunMs !== null && state.nowMs - state.lastRunMs < CATCH_UP_MIN_INTERVAL_MS;
  return state.nodeReady && state.mediaPermissionGranted && !recent;
}
