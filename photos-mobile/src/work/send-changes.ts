/**
 * Sending a change to the cloud at once, for a change that visitors of a
 * public link see: a photo that joins or leaves an album, or is deleted.
 *
 * The regular syncs reach the cloud within 30 seconds of an open app, and in
 * the next background window otherwise, which leaves a removed photo public
 * for that long. A change asked for while a send runs shares one send after
 * it, so a removal of hundreds of photos costs two sends at most.
 */

import type { Timers } from "../deadline";
import { createSyncFollowUp } from "./foreground-sync";

/**
 * The pauses before a send that failed runs again. A busy cloud refuses a
 * request now and then. After the last one the change waits for the next
 * regular sync, as every change on this phone can.
 */
export const SEND_RETRY_MS = [2_000, 8_000];

/** A function that sends what changed. Returns at once and never throws. */
export function createChangeSender(options: {
  readonly send: () => Promise<unknown>;
  readonly timers: Timers;
}): () => void {
  const { send, timers } = options;
  const followUp = createSyncFollowUp();

  async function sendWithRetries(): Promise<void> {
    for (const pause of [...SEND_RETRY_MS, null]) {
      try {
        await send();
        return;
      } catch (err) {
        console.warn(`[sync] could not send a change yet: ${String(err)}`);
        if (pause === null) return;
        await new Promise<void>((resolve) => timers.setTimeout(resolve, pause));
      }
    }
  }

  return () => {
    if (followUp.request() === "queued") return;
    void (async () => {
      do await sendWithRetries();
      while (followUp.finished());
    })();
  };
}
