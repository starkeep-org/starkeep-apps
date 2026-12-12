/**
 * Whether the phone may sync with its cloud (STA-295): one check of the
 * cloud's sync version, shared by everything that syncs.
 */
import { describe, expect, it } from "vitest";
import { SyncVersionMismatchError } from "@starkeep/sync-engine";
import {
  CloudUnansweredError,
  createVersionGate,
  HEALTH_RETRY_MS,
  HEALTH_TIMEOUT_MS,
  VERSION_POLL_MS,
} from "../src/work/version-gate";

type Answer = { readonly version: number } | { readonly status: number } | "offline" | "silent" | "login page";

/** A cloud's `/health`, with time that only the test and the gate's own pauses move. */
function cloud(first: Answer) {
  let now = 1_000_000;
  const state = { answer: first as Answer, asked: 0, hold: null as Promise<void> | null };
  const fetch = (async () => {
    state.asked += 1;
    const { answer } = state;
    if (state.hold) await state.hold;
    if (answer === "offline") throw new TypeError("Network request failed");
    if (answer === "silent") return new Promise<Response>(() => undefined);
    if (answer === "login page") return new Response("<html>Welcome to the hotel</html>");
    if ("status" in answer) return new Response("{}", { status: answer.status });
    return new Response(JSON.stringify({ status: "ok", syncProtocolVersion: answer.version }));
  }) as typeof globalThis.fetch;
  const pauses: number[] = [];
  const gate = createVersionGate({
    url: "https://d1.cloudfront.net/health",
    fetch,
    version: 1,
    now: () => now,
    timers: {
      setTimeout: (handler, ms) => {
        pauses.push(ms);
        // A deadline fires only for a request that never answers.
        if (ms === HEALTH_TIMEOUT_MS && state.answer !== "silent") return null;
        return setTimeout(handler, 0);
      },
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    },
  });
  return { gate, state, pauses, pass: (ms: number) => void (now += ms) };
}

describe("a cloud on the phone's sync version", () => {
  it("lets a sync run, and is asked at most once a minute", async () => {
    const { gate, state, pass } = cloud({ version: 1 });
    expect(await gate.allows()).toBe(true);
    pass(VERSION_POLL_MS - 1);
    expect(await gate.allows()).toBe(true);
    expect(state.asked).toBe(1);
    pass(1);
    expect(await gate.allows()).toBe(true);
    expect(state.asked).toBe(2);
  });

  it("counts a cloud that names no version as version 1", async () => {
    const { gate } = cloud({ version: undefined as unknown as number });
    expect(await gate.allows()).toBe(true);
  });
});

describe("several callers at once", () => {
  it("share one check, and none passes before the answer", async () => {
    const { gate, state } = cloud({ version: 2 });
    let answer!: () => void;
    state.hold = new Promise((resolve) => (answer = resolve));
    const outcomes: boolean[] = [];
    const callers = [gate.allows(), gate.allows(), gate.allows({ now: true })].map((call) =>
      call.then((allowed) => outcomes.push(allowed)),
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(outcomes).toEqual([]);
    answer();
    await Promise.all(callers);
    expect(outcomes).toEqual([false, false, false]);
    expect(state.asked).toBe(1);
  });
});

describe("sync versions that differ", () => {
  it("hold the syncs, name the side to update, and let them run once they match", async () => {
    const { gate, state, pass } = cloud({ version: 2 });
    const seen: boolean[] = [];
    gate.onChange((s) => seen.push(s.open));
    expect(await gate.allows()).toBe(false);
    expect(gate.state()).toMatchObject({ open: false, update: "device", cloudVersion: 2 });

    state.answer = { version: 1 };
    expect(await gate.allows()).toBe(false);
    pass(VERSION_POLL_MS);
    expect(await gate.allows()).toBe(true);
    expect(seen).toEqual([false, true]);
  });

  it("are asked about at once for a person's \"Sync now\"", async () => {
    const { gate, state } = cloud({ version: 2 });
    await gate.allows();
    state.answer = { version: 1 };
    expect(await gate.allows({ now: true })).toBe(true);
  });

  it("close the gate when the cloud refuses a sync, until the next check", async () => {
    const { gate, state, pass } = cloud({ version: 1 });
    await gate.allows();
    pass(VERSION_POLL_MS / 2);
    state.answer = { version: 2 };
    gate.block(new SyncVersionMismatchError(1, 2));
    expect(gate.state()).toMatchObject({ open: false, update: "device" });
    pass(VERSION_POLL_MS / 2);
    expect(await gate.allows()).toBe(false);
    expect(state.asked).toBe(1);
  });

  it("are asked about again after the phone's clock went back", async () => {
    const { gate, state, pass } = cloud({ version: 2 });
    expect(await gate.allows()).toBe(false);
    state.answer = { version: 1 };
    // The network corrects a clock that ran an hour fast.
    pass(-60 * 60_000);
    expect(await gate.allows()).toBe(true);
  });

  it("tell nobody who stopped listening", async () => {
    const { gate } = cloud({ version: 2 });
    let heard = 0;
    gate.onChange(() => (heard += 1))();
    await gate.allows();
    expect(heard).toBe(0);
  });
});

describe("a cloud that does not answer", () => {
  it.each<Answer>(["offline", "silent", "login page", { status: 429 }, { status: 503 }, { status: 403 }, { status: 404 }])(
    "lets no sync run before its first answer, and says so: %o",
    async (answer) => {
      const { gate } = cloud(answer);
      await expect(gate.allows()).rejects.toThrow(CloudUnansweredError);
      // The versions may well match, so nothing says that an update is due.
      expect(gate.state().open).toBe(true);
    },
  );

  it("is asked again by the next sync, without a minute's wait", async () => {
    const { gate, state } = cloud("offline");
    await expect(gate.allows()).rejects.toThrow();
    state.answer = { version: 1 };
    expect(await gate.allows()).toBe(true);
  });

  it("is asked again at once while it turns requests away for a moment", async () => {
    const { gate, state, pauses } = cloud({ status: 503 });
    const call = gate.allows();
    state.answer = { status: 429 };
    while (state.asked < 2) await new Promise((resolve) => setTimeout(resolve, 0));
    state.answer = { version: 1 };
    expect(await call).toBe(true);
    expect(pauses.filter((ms) => ms !== HEALTH_TIMEOUT_MS)).toEqual(HEALTH_RETRY_MS);
  });

  it.each<Answer>(["offline", { status: 503 }])("keeps the last answer once it gave one: %o", async (answer) => {
    const same = cloud({ version: 1 });
    await same.gate.allows();
    same.state.answer = answer;
    same.pass(VERSION_POLL_MS);
    expect(await same.gate.allows()).toBe(true);

    const other = cloud({ version: 2 });
    await other.gate.allows();
    other.state.answer = answer;
    other.pass(VERSION_POLL_MS);
    expect(await other.gate.allows()).toBe(false);
  });

  it("gives no answer by one that arrives after the phone stopped waiting", async () => {
    let late!: (response: Response) => void;
    const gate = createVersionGate({
      url: "https://d1.cloudfront.net/health",
      fetch: (() => new Promise<Response>((resolve) => (late = resolve))) as typeof globalThis.fetch,
      version: 1,
      timers: { setTimeout: (handler) => setTimeout(handler, 0), clearTimeout: () => undefined },
    });
    await expect(gate.allows()).rejects.toThrow(CloudUnansweredError);
    late(new Response(JSON.stringify({ syncProtocolVersion: 2 })));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await expect(gate.allows()).rejects.toThrow(CloudUnansweredError);
  });

  it("is no error for the screen's own check", async () => {
    const { gate } = cloud("offline");
    await expect(gate.check()).resolves.toBeUndefined();
  });
});
