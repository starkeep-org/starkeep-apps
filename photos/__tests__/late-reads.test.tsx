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

const BEACH = { id: "b".repeat(32), title: "Beach", coverRecordId: null, createdAtMs: 1 };
const TRIP = { id: "c".repeat(32), title: "Trip", coverRecordId: null, createdAtMs: 1 };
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
  vi.restoreAllMocks();
});

describe("the first load of a page answers late", () => {
  it("keeps an album that the member made meanwhile (PHOTOS-SHARE-102)", async () => {
    const { result } = renderHook(() => useAlbums(() => {}, () => {}));
    act(() => void result.current.create("Beach"));
    await answer("POST", "/api/albums", { album: BEACH });
    await answer("GET", "/api/albums", { albums: [TRIP], deletedIds: [] });
    expect(result.current.albums.map((a) => a.title)).toEqual(["Beach", "Trip"]);
  });

  it("keeps the new name of an album, and leaves a deleted one out", async () => {
    const { result } = renderHook(() => useAlbums(() => {}, () => {}));
    act(() => void result.current.create("Beach"));
    await answer("POST", "/api/albums", { album: BEACH });
    act(() => void result.current.rename(BEACH, "Shore"));
    await answer("PATCH", `/api/albums/${BEACH.id}`, { ok: true });
    act(() => void result.current.create("Trip"));
    await answer("POST", "/api/albums", { album: TRIP });
    act(() => void result.current.remove(TRIP, { anyway: true }));
    await answer("DELETE", `/api/albums/${TRIP.id}`, { ok: true });
    await answer("GET", "/api/albums", { albums: [TRIP, BEACH], deletedIds: [] });
    expect(result.current.albums.map((a) => a.title)).toEqual(["Shore"]);
  });

  it("shows a new album once when the list holds it before its creation answers (PHOTOS-SHARE-102)", async () => {
    const { result } = renderHook(() => useAlbums(() => {}, () => {}));
    act(() => void result.current.create("Beach"));
    await answer("GET", "/api/albums", { albums: [BEACH, TRIP], deletedIds: [] });
    await answer("POST", "/api/albums", { album: BEACH });
    expect(result.current.albums.map((a) => a.title)).toEqual(["Beach", "Trip"]);
  });

  it("keeps a cover image that the member set meanwhile (PHOTOS-LIB-086)", async () => {
    const { result } = renderHook(() => useCoverImage(), { wrapper: CoverImageProvider });
    const older = waiting.shift()!;
    act(() => void result.current.pick(new File(["x"], "new.jpg", { type: "image/jpeg" })));
    await answer("PUT", COVER, { ok: true });
    await answer("GET", COVER, { url: "https://files.test/new" });
    waiting.push(older);
    await answer("GET", COVER, { url: null });
    expect(result.current.url).toBe("https://files.test/new");
  });

  it("shows the picture that the member picked when the new cover cannot be read back (PHOTOS-LIB-086)", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:picked");
    const { result } = renderHook(() => useCoverImage(), { wrapper: CoverImageProvider });
    const older = waiting.shift()!;
    act(() => void result.current.pick(new File(["x"], "new.jpg", { type: "image/jpeg" })));
    await answer("PUT", COVER, { ok: true });
    await answer("GET", COVER, { message: "Service Unavailable" }, 503);
    waiting.push(older);
    await answer("GET", COVER, { url: "https://files.test/old" });
    expect(result.current.url).toBe("blob:picked");
  });

  it("keeps the page without a cover image that the member removed meanwhile", async () => {
    const { result } = renderHook(() => useCoverImage(), { wrapper: CoverImageProvider });
    act(() => void result.current.remove());
    await answer("DELETE", COVER, { ok: true });
    await answer("GET", COVER, { url: "https://files.test/old" });
    expect(result.current.url).toBeNull();
  });
});

describe("the albums load again after the cloud refused the account", () => {
  const openAlbums = (refused: boolean) =>
    renderHook((props) => useAlbums(() => {}, () => {}, props.refused), { initialProps: { refused } });

  it("keeps an album that the member made meanwhile", async () => {
    const { result, rerender } = openAlbums(true);
    rerender({ refused: false });
    act(() => void result.current.create("Beach"));
    await answer("POST", "/api/albums", { album: BEACH });
    await answer("GET", "/api/albums", { albums: [TRIP], deletedIds: [] });
    expect(result.current.albums.map((a) => a.title)).toEqual(["Beach", "Trip"]);
  });

  it("shows the name another device gave an album since, not this page's older one", async () => {
    const { result, rerender } = openAlbums(false);
    await answer("GET", "/api/albums", { albums: [BEACH], deletedIds: [] });
    act(() => void result.current.rename(BEACH, "Shore"));
    await answer("PATCH", `/api/albums/${BEACH.id}`, { ok: true });
    rerender({ refused: true });
    rerender({ refused: false });
    await answer("GET", "/api/albums", { albums: [{ ...BEACH, title: "Harbour" }], deletedIds: [] });
    expect(result.current.albums.map((a) => a.title)).toEqual(["Harbour"]);
  });
});
