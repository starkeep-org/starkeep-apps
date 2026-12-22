/**
 * Asking a busy cloud again during a sign-in.
 *
 * A deployment runs few Lambda functions at once. While all of them work, API
 * Gateway turns a request away with 429 or 503 before any code of the cloud
 * runs. The sync goes round again after such an answer. A sign-in happens
 * once, with the member waiting, so its own requests repeat here instead of
 * ending the sign-in.
 *
 * Only for a request that is safe to repeat. The sign-in settings are a read,
 * and the cloud answers a second registration of the same key with success.
 */

import type { Timers } from "../deadline";

/** The pauses before asking a busy cloud again. The request goes out once more after each. */
export const BUSY_RETRY_MS: readonly number[] = [1_000, 3_000, 6_000];

/** The longest pause a `Retry-After` header can ask for. The member is waiting. */
export const LONGEST_PAUSE_MS = 10_000;

/** A `Retry-After` header's seconds, bounded, or null for no header and for the header's date form. */
function askedPauseMs(header: string | null): number | null {
  if (!header?.trim()) return null;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1_000, LONGEST_PAUSE_MS) : null;
}

/** `fetchImpl`, which asks again after a pause while the cloud answers 429 or 503. */
export function askAgainWhileBusy(fetchImpl: typeof fetch, timers: Timers): typeof fetch {
  return (async (...request: Parameters<typeof fetch>) => {
    let response = await fetchImpl(...request);
    for (const pause of BUSY_RETRY_MS) {
      if (response.status !== 429 && response.status !== 503) break;
      const ms = askedPauseMs(response.headers.get("Retry-After")) ?? pause;
      await new Promise<void>((resolve) => timers.setTimeout(resolve, ms));
      response = await fetchImpl(...request);
    }
    return response;
  }) as typeof fetch;
}
