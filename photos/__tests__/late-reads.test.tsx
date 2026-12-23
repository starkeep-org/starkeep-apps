// @vitest-environment jsdom
/**
 * A read of the albums or the cover image that answers after the member's own
 * change. Such an answer can predate the change, so the change must stand.
 *
 * Each test answers the requests by hand, to put them in the order it needs.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { CoverImageProvider, useCoverImage } from "../src/lib/CoverImage";
import { useAlbums } from "../src/lib/use-albums";

const BEACH = { id: "b".repeat(32), title: "Beach", coverRecordId: null };
const TRIP = { id: "c".repeat(32), title: "Trip", coverRecordId: null };
const COVER = "/api/photos/cover";

interface Waiting {
  readonly method: string;
  readonly url: string;
  readonly settle: (res: Response) => void;
}
let waiting: Waiting[];

/** Answer the oldest open request of `method` for `url`. */
async function answer(method: string, url: string, body: unknown, status = 200): Promise<void> {
  const at = waiting.findIndex((w) => w.method === method && w.url === url);
  if (at < 0) throw new Error(`no open ${method} ${url}`);
  const [request] = waiting.splice(at, 1);
  await act(async () => {
    request!.settle(Response.json(body, { status }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  waiting = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (url: string, init?: RequestInit) =>
        new Promise<Response>((settle) => waiting.push({ method: init?.method ?? "GET", url: String(url), settle })),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the first load of a page answers late", () => {
  // Expected to fail until STA-476 is fixed: the older list replaces the
  // page's albums, and the new one is missing until a reload.
  it.fails("keeps an album that the member made meanwhile", async () => {
    const { result } = renderHook(() => useAlbums(() => {}, () => {}));
    act(() => void result.current.create("Beach"));
    await answer("POST", "/api/albums", { album: BEACH });
    await answer("GET", "/api/albums", { albums: [TRIP], deletedIds: [] });
    expect(result.current.albums.map((a) => a.title)).toContain("Beach");
  });

  // Expected to fail until STA-476 is fixed: the page adds the new album to a
  // list that already holds it.
  it.fails("shows a new album once when the list holds it before its creation answers", async () => {
    const { result } = renderHook(() => useAlbums(() => {}, () => {}));
    act(() => void result.current.create("Beach"));
    await answer("GET", "/api/albums", { albums: [BEACH, TRIP], deletedIds: [] });
    await answer("POST", "/api/albums", { album: BEACH });
    expect(result.current.albums.map((a) => a.title)).toEqual(["Beach", "Trip"]);
  });

  // Expected to fail until STA-476 is fixed: the older answer replaces the new
  // image, which is missing until a reload.
  it.fails("keeps a cover image that the member set meanwhile", async () => {
    const { result } = renderHook(() => useCoverImage(), { wrapper: CoverImageProvider });
    const older = waiting.shift()!;
    act(() => void result.current.pick(new File(["x"], "new.jpg", { type: "image/jpeg" })));
    await answer("PUT", COVER, { ok: true });
    await answer("GET", COVER, { url: "https://files.test/new" });
    waiting.push(older);
    await answer("GET", COVER, { url: null });
    expect(result.current.url).toBe("https://files.test/new");
  });
});
