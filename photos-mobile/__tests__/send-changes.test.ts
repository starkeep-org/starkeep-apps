/**
 * Sending a change at once (PHOTOS-MOB-145, PHOTOS-MOB-146): how many sends a
 * burst of changes costs, and when a failed one gives up.
 */
import { describe, expect, it, vi } from "vitest";
import { createChangeSender, SEND_RETRY_MS } from "../src/work/send-changes";
import { REAL_TIMERS } from "../src/deadline";

describe("sending changes", () => {
  it("sends once for the first of many changes, and once for all the others", async () => {
    let finish = () => {};
    const send = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const changed = createChangeSender({ send, timers: REAL_TIMERS });
    for (let i = 0; i < 500; i += 1) changed();
    expect(send).toHaveBeenCalledTimes(1);
    finish();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(send).toHaveBeenCalledTimes(2);
    changed();
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("gives up after its last pause, and sends the next change", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const send = vi.fn(async () => Promise.reject(new Error("busy")));
      const changed = createChangeSender({ send, timers: REAL_TIMERS });
      changed();
      await vi.advanceTimersByTimeAsync(SEND_RETRY_MS[0]! - 1);
      expect(send).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(send).toHaveBeenCalledTimes(1 + SEND_RETRY_MS.length);
      changed();
      expect(send).toHaveBeenCalledTimes(2 + SEND_RETRY_MS.length);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
});
