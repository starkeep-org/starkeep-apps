/**
 * The grid leaves out the photos whose renditions answer found no file, and
 * the viewer's next and previous step past them (PHOTOS-SHARE-065,
 * PHOTOS-SHARE-068).
 */
import { describe, expect, it } from "vitest";
import { stepNeighbours, withoutRecords } from "../src/lib/shown-photos";

const photos = ["a", "b", "c", "d", "e"].map((id) => ({ id }));

describe("withoutRecords", () => {
  it("leaves out the photos with no file, in the library's order", () => {
    expect(withoutRecords(photos, new Set(["b", "d"])).map((p) => p.id)).toEqual(["a", "c", "e"]);
  });

  it("returns the same list when every photo has a file", () => {
    expect(withoutRecords(photos, new Set())).toBe(photos);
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
