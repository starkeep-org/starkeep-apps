/**
 * The grid leaves out the photos whose renditions answer found no file, and
 * the viewer's next and previous step past them (PHOTOS-SHARE-065,
 * PHOTOS-SHARE-068).
 */
import { describe, expect, it } from "vitest";
import { compareCaptureOrder, type AppImage } from "../src/photos-lib/client";
import { stepNeighbours, withinPages, withoutRecords } from "../src/lib/shown-photos";
import { photoReducer } from "../src/photos-ui/context/photo-context";

const photos = ["a", "b", "c", "d", "e"].map((id) => ({ id }));

describe("withoutRecords", () => {
  it("leaves out the photos with no file, in the library's order", () => {
    expect(withoutRecords(photos, new Set(["b", "d"])).map((p) => p.id)).toEqual(["a", "c", "e"]);
  });

  it("returns the same list when every photo has a file", () => {
    expect(withoutRecords(photos, new Set())).toBe(photos);
  });
});

describe("withinPages", () => {
  const photo = (id: string, capturedAt: string | null, createdAt = "2026-12-01T10:00:00.000Z") =>
    ({ id, exif: { capturedAt }, createdAt, updatedAt: createdAt }) as AppImage;
  const empty = { images: [], nextCursor: null, pageEnd: null, loading: false, loaded: false, policies: null };
  const ids = (list: AppImage[]) => list.map((p) => p.id);
  const shown = (state: ReturnType<typeof photoReducer>) =>
    ids(withinPages([...state.images].sort(compareCaptureOrder), state.pageEnd, state.nextCursor !== null));

  it("holds back a photo that sorts after the last page, until the pages reach it", () => {
    let state = photoReducer(empty, {
      type: "ADD_PAGE",
      images: [photo("a", "2026-11-05T00:00:00.000Z"), photo("b", "2026-11-04T00:00:00.000Z")],
      nextCursor: "x",
    });
    state = photoReducer(state, {
      type: "UPSERT_IMAGES",
      images: [photo("d", "2026-11-02T00:00:00.000Z"), photo("undated", null)],
    });
    expect(shown(state)).toEqual(["a", "b"]);
    state = photoReducer(state, {
      type: "ADD_PAGE",
      images: [photo("c", "2026-11-03T00:00:00.000Z"), photo("e", "2026-11-01T00:00:00.000Z")],
      nextCursor: "y",
    });
    expect(shown(state)).toEqual(["a", "b", "c", "d", "e"]);
    expect(shown(photoReducer(state, { type: "ADD_PAGE", images: [], nextCursor: null }))).toEqual([
      "a", "b", "c", "d", "e", "undated",
    ]);
  });

  // The server orders photos that arrived within one millisecond by a finer
  // clock than the page receives, and the page falls back to their ids.
  it("shows every photo of a page whose last photos arrived in the same millisecond", () => {
    const same = "2026-11-05T00:00:00.000Z";
    const state = photoReducer(empty, {
      type: "ADD_PAGE",
      images: [photo("z", same), photo("m", same), photo("a", same)],
      nextCursor: "x",
    });
    expect(shown(state)).toEqual(["a", "m", "z"]);
  });

  it("keeps the newer state of a photo when an older answer arrives last", () => {
    const newer = photo("a", "2026-11-05T00:00:00.000Z", "2026-12-02T10:00:00.000Z");
    const older = photo("a", "2026-11-01T00:00:00.000Z", "2026-12-01T10:00:00.000Z");
    const state = photoReducer({ ...empty, images: [newer] }, { type: "ADD_PAGE", images: [older], nextCursor: null });
    expect(state.images).toEqual([newer]);
  });
});

describe("stepNeighbours", () => {
  it("steps to the photos beside the open one", () => {
    const { previous, next } = stepNeighbours(photos, 2, new Set());
    expect([previous?.id, next?.id]).toEqual(["b", "d"]);
  });

  it("steps past photos with no file", () => {
    const { previous, next } = stepNeighbours(photos, 2, new Set(["b", "d"]));
    expect([previous?.id, next?.id]).toEqual(["a", "e"]);
  });

  it("offers no step past the end when only photos with no file remain there", () => {
    const { previous, next } = stepNeighbours(photos, 2, new Set(["a", "b", "d", "e"]));
    expect([previous, next]).toEqual([null, null]);
  });

  it("offers nothing for a photo that is not in the list", () => {
    expect(stepNeighbours(photos, -1, new Set())).toEqual({ previous: null, next: null });
  });
});
