/** The limit on the cloud's answers to a sync, one question at a time. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOUD_ANSWER_LIMIT_MS, limitAnswers } from "../src/answer-limit";
import { REAL_TIMERS } from "../src/deadline";
import { CloudUnansweredError } from "../src/work/version-gate";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A cloud that answers each question after `ms`, and the same cloud with the limit. */
function answeringAfter(ms: number) {
  const answer = <T>(value: T) => () => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
  const cloud = {
    transport: { exchange: answer("drive's rows") },
    readDeploymentSettings: answer("the settings"),
    readSyncUser: answer({ userId: "user-1" }),
    photos: { transport: { exchange: answer("photos' rows") }, remoteObjectStorage: {} },
    remoteObjectStorage: {},
  };
  const limited = limitAnswers(cloud as never, REAL_TIMERS) as typeof cloud;
  return { cloud, limited };
}

const questions = (cloud: ReturnType<typeof answeringAfter>["limited"]) => [
  cloud.transport.exchange(),
  cloud.photos.transport.exchange(),
  cloud.readDeploymentSettings(),
  cloud.readSyncUser(),
];

describe("each question of a sync, on both channels", () => {
  it("ends once its answer took too long, and an answer after that changes nothing", async () => {
    const { limited } = answeringAfter(CLOUD_ANSWER_LIMIT_MS + 1_000);
    const outcomes = Promise.allSettled(questions(limited));
    await vi.advanceTimersByTimeAsync(CLOUD_ANSWER_LIMIT_MS + 5_000);
    for (const outcome of await outcomes) {
      expect(outcome).toEqual({ status: "rejected", reason: new CloudUnansweredError() });
    }
  });

  it("takes an answer that a slow connection brings within the limit", async () => {
    const { limited } = answeringAfter(CLOUD_ANSWER_LIMIT_MS - 1_000);
    const answers = Promise.all(questions(limited));
    await vi.advanceTimersByTimeAsync(CLOUD_ANSWER_LIMIT_MS);
    expect(await answers).toEqual(["drive's rows", "photos' rows", "the settings", { userId: "user-1" }]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("leaves the files without a limit", () => {
  const { cloud, limited } = answeringAfter(0);
  expect(limited.remoteObjectStorage).toBe(cloud.remoteObjectStorage);
  expect(limited.photos.remoteObjectStorage).toBe(cloud.photos.remoteObjectStorage);
});
