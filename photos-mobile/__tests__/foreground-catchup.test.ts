/**
 * Whether opening the app looks at the camera roll.
 *
 * Every branch here is a rule about *not* doing something — not reading a
 * camera roll nobody granted, not repeating a pass because somebody glanced at
 * another app. What the open app syncs has its tests in `open-app-sync.test.ts`.
 */
import { describe, it, expect } from "vitest";
import { mayCatchUp, CATCH_UP_MIN_INTERVAL_MS, type CatchUpState } from "../src/work/foreground-catchup";

const NOW = 1_700_000_000_000;

function state(overrides: Partial<CatchUpState> = {}): CatchUpState {
  return { nodeReady: true, mediaPermissionGranted: true, lastRunMs: null, nowMs: NOW, ...overrides };
}

describe("a catch-up pass", () => {
  it("runs on a ready node with permission held", () => {
    expect(mayCatchUp(state())).toBe(true);
  });

  it("waits for the node to open", () => {
    expect(mayCatchUp(state({ nodeReady: false }))).toBe(false);
  });

  it("does not run without the permission", () => {
    // Never requested from an automatic pass: a system dialog on app launch
    // asks for something before saying what for.
    expect(mayCatchUp(state({ mediaPermissionGranted: false }))).toBe(false);
  });

  it("does not run inside the interval since the last pass", () => {
    // Returning from the permission dialog, the sign-in screen and the share
    // sheet each deliver an `active` transition. One intention, three passes.
    expect(mayCatchUp(state({ lastRunMs: NOW - (CATCH_UP_MIN_INTERVAL_MS - 1) }))).toBe(false);
  });

  it("runs again once the interval has passed", () => {
    expect(mayCatchUp(state({ lastRunMs: NOW - CATCH_UP_MIN_INTERVAL_MS }))).toBe(true);
  });
});
