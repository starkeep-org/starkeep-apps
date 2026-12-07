// @vitest-environment jsdom
/**
 * Records with no file this surface can load stay off the page, and arrive
 * once a file does, without a reload (PHOTOS-SHARE-065, PHOTOS-MOBSYNC-026).
 *
 * A file's arrival does not move its record's `updated_at`, so the delta never
 * brings such a record back. The hook asks about it by id instead, at a
 * growing interval of up to one minute.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

const listPhotos = vi.fn();
const listPhotosSince = vi.fn();
const listPhotosByIds = vi.fn();
const listDeletedPhotosSince = vi.fn();

vi.mock("../src/lib/data-server-client", () => ({
  listPhotos: (...args: unknown[]) => listPhotos(...args),
  listPhotosSince: (...args: unknown[]) => listPhotosSince(...args),
  listPhotosByIds: (...args: unknown[]) => listPhotosByIds(...args),
  listDeletedPhotosSince: (...args: unknown[]) => listDeletedPhotosSince(...args),
  getLatestLibraryPolicies: () => null,
  LIST_BY_IDS_MAX: 100,
}));
vi.mock("../src/lib/runtime-config", () => ({ fetchRuntimeConfig: async () => null }));

import {
  HELD_RECHECK_MAX_MS,
  HELD_RECHECK_START_MS,
  usePhotoFreshness,
} from "../src/lib/usePhotoFreshness";

function record(id: string, loadable: boolean, updatedAt = "2026-09-01T00:00:00.000Z") {
  return { id, type: "image/jpeg", mime_type: "image/jpeg", updated_at: updatedAt, metadata: null, loadable };
}

let loaded: string[];
let merged: string[][];

async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function mount() {
  loaded = [];
  merged = [];
  const hook = renderHook(() =>
    usePhotoFreshness({
      onInitialLoad: (images) => (loaded = images.map((i) => i.id)),
      onMerge: (images) => merged.push(images.map((i) => i.id)),
      onLoadingChange: () => {},
      onError: () => {},
    }),
  );
  await flush();
  return hook;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.clearAllMocks();
  listDeletedPhotosSince.mockResolvedValue({ records: [], hasMore: false });
  listPhotosSince.mockResolvedValue({ records: [], hasMore: false });
  globalThis.EventSource = class {
    close() {}
  } as unknown as typeof EventSource;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("records with no file to load", () => {
  it("leaves a fileless record off the first load, and adds it once a file arrives", async () => {
    listPhotos.mockResolvedValue([record("shown", true), record("held", false)]);
    listPhotosByIds.mockResolvedValueOnce([record("held", true)]);

    await mount();
    expect(loaded).toEqual(["shown"]);
    expect(listPhotosByIds).not.toHaveBeenCalled();

    await advance(HELD_RECHECK_START_MS);
    expect(listPhotosByIds).toHaveBeenCalledWith(["held"]);
    expect(merged).toEqual([["held"]]);

    // Nothing is held any more, so the hook stops asking.
    await advance(HELD_RECHECK_MAX_MS * 2);
    expect(listPhotosByIds).toHaveBeenCalledTimes(1);
  });

  it("asks again at a doubling interval, up to one minute, while no file arrives", async () => {
    listPhotos.mockResolvedValue([record("held", false)]);
    listPhotosByIds.mockResolvedValue([record("held", false)]);

    await mount();
    await advance(HELD_RECHECK_START_MS);
    expect(listPhotosByIds).toHaveBeenCalledTimes(1);
    await advance(HELD_RECHECK_START_MS * 2);
    expect(listPhotosByIds).toHaveBeenCalledTimes(2);
    await advance(HELD_RECHECK_START_MS * 4);
    expect(listPhotosByIds).toHaveBeenCalledTimes(3);
    await advance(HELD_RECHECK_START_MS * 8);
    expect(listPhotosByIds).toHaveBeenCalledTimes(4);
    await advance(HELD_RECHECK_MAX_MS);
    expect(listPhotosByIds).toHaveBeenCalledTimes(5);
    expect(merged).toEqual([]);
  });

  it("stops asking about a held record that was deleted", async () => {
    listPhotos.mockResolvedValue([record("held", false)]);
    listPhotosByIds.mockResolvedValue([]);

    await mount();
    await advance(HELD_RECHECK_START_MS);
    await advance(HELD_RECHECK_MAX_MS * 2);
    expect(listPhotosByIds).toHaveBeenCalledTimes(1);
  });

  it("keeps a fileless record from the delta off the page, and still moves the watermark past it", async () => {
    listPhotos.mockResolvedValue([record("seed", true)]);
    listPhotosSince.mockResolvedValueOnce({
      records: [record("held", false, "2026-09-02T00:00:00.000Z")],
      hasMore: false,
    });
    listPhotosByIds.mockResolvedValue([record("held", false)]);

    const { result } = await mount();
    await act(async () => {
      result.current.kick();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(merged).toEqual([]);

    await act(async () => {
      result.current.kick();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(listPhotosSince.mock.calls.map((c) => c[0])).toEqual([
      "2026-09-01T00:00:00.000Z",
      "2026-09-02T00:00:00.000Z",
    ]);
    await advance(HELD_RECHECK_START_MS);
    expect(listPhotosByIds).toHaveBeenCalledWith(["held"]);
  });

  it("keeps the records one request found when a later request of the same re-check fails", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `h${String(i).padStart(3, "0")}`);
    listPhotos.mockResolvedValue(ids.map((id) => record(id, false)));
    let busy = true;
    // The data server answers by id, and throttles any request that asks about
    // a record from the busy range while `busy` holds.
    listPhotosByIds.mockImplementation(async (asked: string[]) => {
      if (busy && asked.some((id) => id >= "h100")) throw new Error("503 Service Unavailable");
      return asked.map((id) => record(id, true));
    });

    await mount();
    await advance(HELD_RECHECK_START_MS);
    expect(merged.flat()).toEqual(ids.slice(0, 100));

    // Something arrived, so the next round comes at the start interval and
    // asks only about the records still held.
    busy = false;
    await advance(HELD_RECHECK_START_MS);
    expect(listPhotosByIds).toHaveBeenLastCalledWith(ids.slice(100));
    expect(merged.flat()).toEqual(ids);
  });

  it("sends nothing more to a data server that refused a request, and asks about the rest next round", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `h${String(i).padStart(3, "0")}`);
    listPhotos.mockResolvedValue(ids.map((id) => record(id, false)));
    let busy = true;
    // The second of three requests meets a busy data server.
    listPhotosByIds.mockImplementation(async (asked: string[]) => {
      if (busy && asked.some((id) => id >= "h100" && id < "h200")) {
        throw new Error("503 Service Unavailable");
      }
      return asked.map((id) => record(id, true));
    });

    await mount();
    await advance(HELD_RECHECK_START_MS);
    expect(listPhotosByIds.mock.calls.map((c) => c[0])).toEqual([ids.slice(0, 100), ids.slice(100, 200)]);
    expect(merged.flat()).toEqual(ids.slice(0, 100));

    busy = false;
    listPhotosByIds.mockClear();
    await advance(HELD_RECHECK_START_MS);
    expect(listPhotosByIds.mock.calls.map((c) => c[0])).toEqual([ids.slice(100, 200), ids.slice(200)]);
    expect(merged.flat()).toEqual(ids);
  });
});
