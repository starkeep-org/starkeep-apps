/**
 * @vitest-environment jsdom
 *
 * How long the page uses a link to a photo's own file. The cloud signs a link of
 * another member's library for one hour and an own link for six.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const place = vi.hoisted(() => ({ viewId: null as string | null, asked: 0 }));
vi.mock("../src/lib/library-view", () => ({ useViewId: () => place.viewId }));
vi.mock("../src/lib/data-server-client", () => ({
  getPhotoFileUrls: async (ids: string[]) => new Map(ids.map((id) => [id, `${id}-${++place.asked}`])),
}));

import { useFullSizeUrlCache } from "../src/lib/use-full-size-url-cache";

const MINUTE = 60_000;

beforeEach(() => {
  place.asked = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it.each([
  ["another member's library", "a-view", 59],
  ["the own library", null, 359],
])("asks again before a link of %s ends", async (_library, viewId, lastMinute) => {
  place.viewId = viewId;
  const { result } = renderHook(() => useFullSizeUrlCache());
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  expect(result.current("p1")).toBeNull();
  await wait(100);
  expect(result.current("p1")).toBe("p1-1");
  await wait(40 * MINUTE);
  expect(result.current("p1")).toBe("p1-1");
  await wait((lastMinute - 40) * MINUTE);
  expect(result.current("p1")).toBeNull();
  await wait(100);
  expect(result.current("p1")).toBe("p1-2");
});
