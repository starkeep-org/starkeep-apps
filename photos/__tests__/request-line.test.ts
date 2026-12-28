/** The line of the page's requests in the cloud: at most three at once, and the ones that a person waits for first. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequestLine, IN_FLIGHT_MAX, LEAVES_AFTER_MS, rankOf } from "../src/lib/request-line";

const VIEW = "/api/library-views/22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the line of requests", () => {
  it("sends at most three at once, in the order that the page needs", async () => {
    const line = createRequestLine();
    const sent: string[] = [];
    const answers: Array<() => void> = [];
    const send = (path: string) =>
      line.run(rankOf("GET", path), () => {
        sent.push(path);
        return new Promise<void>((resolve) => answers.push(resolve));
      });
    const done = [
      "/api/public-links",
      `${VIEW}/library`,
      "/api/library-views",
      "/api/albums",
      "/api/photos/cover",
      "/api/photos/library?newest_change=1",
    ].map(send);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(["/api/photos/library?newest_change=1", "/api/photos/cover", "/api/albums"]);
    // What the member asks for goes ahead of everything that waits.
    void send("/api/photos/captions/r1");
    for (let i = 0; i < 7; i++) {
      expect(sent.length - i).toBeLessThanOrEqual(IN_FLIGHT_MAX);
      answers[i]!();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(sent.slice(3)).toEqual([
      "/api/photos/captions/r1",
      "/api/library-views",
      `${VIEW}/library`,
      "/api/public-links",
    ]);
    await Promise.all(done);
  });

  it("goes on after ten seconds without an answer, and after a failure", async () => {
    const line = createRequestLine();
    const silent = () => new Promise<never>(() => {});
    for (let i = 0; i < IN_FLIGHT_MAX; i++) void line.run(0, silent);
    const failing = line.run(0, () => Promise.reject(new Error("no network")));
    const heard = expect(failing).rejects.toThrow("no network");
    const last = vi.fn(async () => "here");
    const answer = line.run(1, last);
    await vi.advanceTimersByTimeAsync(LEAVES_AFTER_MS - 1);
    expect(last).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await heard;
    expect(await answer).toBe("here");
  });
});
