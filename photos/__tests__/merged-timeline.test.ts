/**
 * The rules of one timeline from several libraries (STA-461), over many random
 * pairs of libraries.
 */
import { describe, expect, it } from "vitest";
import { compareCaptureOrder, type AppImage } from "../src/photos-lib/client";
import { mergeTimeline, type TimelineLibrary } from "../src/lib/merged-timeline";

const NONE: ReadonlySet<string> = new Set();

function photo(id: string, capturedAt: string | null, createdAt: string, contentHash = id): AppImage {
  return { id, contentHash, createdAt, dateTakenOverride: null, exif: { capturedAt } } as unknown as AppImage;
}

/** The library after `count` of its photos have loaded. */
function loaded(all: AppImage[], count: number, change: Partial<TimelineLibrary> = {}): TimelineLibrary {
  const known = all.slice(0, count);
  return {
    known,
    pageEnd: known.at(-1) ?? null,
    hasMore: count < all.length,
    loaded: true,
    late: false,
    withoutFile: NONE,
    ...change,
  };
}

/** Numbers between 0 and 1 that are the same on every run. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + Math.floor(n) * 86_400_000).toISOString();

function library(name: string, size: number, next: () => number, common: string[]): AppImage[] {
  const hashes = [...Array.from({ length: size }, (_, i) => `${name}-${i}`), ...common];
  return hashes
    .map((hash) => {
      // The same file carries the same capture time, and arrived on another day.
      const own = hash.startsWith(name);
      const capturedAt = own
        ? next() < 0.25 ? null : day(next() * 40)
        : hash.endsWith("undated") ? null : day(hash.length * 3);
      return photo(own ? hash : `${name}:${hash}`, capturedAt, day(next() * 300), hash);
    })
    .sort(compareCaptureOrder);
}

/** The whole timeline: each file once, at the place of its first copy, as the own copy. */
function whole(own: AppImage[], other: AppImage[]): string[] {
  const files = new Map<string, AppImage[]>();
  for (const each of [...own, ...other]) files.set(each.contentHash!, [...(files.get(each.contentHash!) ?? []), each]);
  return [...files.values()]
    .sort((a, b) => compareCaptureOrder([...a].sort(compareCaptureOrder)[0]!, [...b].sort(compareCaptureOrder)[0]!))
    .map((copies) => copies[0]!.contentHash!);
}

const files = (photos: AppImage[]) => photos.map((p) => p.contentHash!);

describe("one timeline from two libraries", () => {
  it("shows the exact beginning of the whole timeline after every page, and loses no photo (PHOTOS-SHARE-113)", () => {
    const next = random(7);
    for (let pair = 0; pair < 4000; pair++) {
      const common = ["c", "cc", "ccc", "c-undated", "cc-undated", "ccc-undated"];
      const own = library("own", Math.floor(next() * 60), next, common);
      const other = library("other", Math.floor(next() * 60), next, common);
      const all = whole(own, other);
      const page = 5 + Math.floor(next() * 8);
      const counts = [page, page];
      let before: string[] = [];
      for (let step = 0; ; step++) {
        const now = mergeTimeline(loaded(own, counts[0]!), [loaded(other, counts[1]!)], null);
        const shown = files(now.photos);
        if (shown.some((file, i) => file !== all[i])) {
          expect(shown, `pair ${pair}, step ${step}`).toEqual(all.slice(0, shown.length));
        }
        expect(shown.length).toBeGreaterThanOrEqual(before.length);
        before = shown;
        if (now.next === null) break;
        counts[now.next]! += page;
      }
      expect(before).toEqual(all);
    }
  });

  it("shows the same file once, as the own copy, at the place of the first copy (PHOTOS-SHARE-114)", () => {
    const own = [photo("mine", null, day(1), "same")];
    const other = [photo("x", null, day(9)), photo("theirs", null, day(8), "same"), photo("y", null, day(5))];
    const { photos } = mergeTimeline(loaded(own, 1), [loaded(other, 3)], null);
    expect(photos.map((p) => p.id)).toEqual(["x", "mine", "y"]);
  });

  it("takes an own copy that the page knows from beyond the loaded pages", () => {
    const own = [photo("a", day(9), day(9)), photo("mine", null, day(1), "same")];
    const other = [photo("theirs", null, day(8), "same")];
    const far = loaded(own, 1, { known: own });
    expect(mergeTimeline(far, [loaded(other, 1)], null).photos.map((p) => p.id)).toEqual(["a"]);
    const near = loaded(own, 1, { known: own, pageEnd: photo("later", null, day(5)) });
    expect(mergeTimeline(near, [loaded(other, 1)], null).photos.map((p) => p.id)).toEqual(["a", "mine"]);
  });

  it("shows the other member's copy while the own one has no file", () => {
    const own = [photo("mine", day(1), day(1), "same")];
    const other = [photo("theirs", day(1), day(2), "same")];
    const waits = { withoutFile: new Set(["mine"]) };
    const both = mergeTimeline(loaded(own, 1, waits), [loaded(other, 1)], null);
    expect(both.photos.map((p) => p.id)).toEqual(["theirs"]);
    expect(both.hidden.size).toBe(0);
    const none = mergeTimeline(loaded(own, 1, waits), [loaded(other, 1, { withoutFile: new Set(["theirs"]) })], null);
    expect([...none.hidden]).toEqual(["mine"]);
  });
});

describe("a library that does not answer", () => {
  const own = [9, 7, 5, 3].map((n) => photo(`own${n}`, day(n), day(n)));
  const other = [8, 6, 4, 2].map((n) => photo(`other${n}`, day(n), day(n)));
  const ids = (t: { photos: AppImage[] }) => t.photos.map((p) => p.id);

  it("waits for the own library alone", () => {
    const none = { loaded: false, hasMore: false };
    expect(ids(mergeTimeline(loaded(own, 0, none), [loaded(other, 4)], null))).toEqual([]);
    expect(ids(mergeTimeline(loaded(own, 4), [loaded(other, 0, none)], null))).toEqual(["own9", "own7", "own5", "own3"]);
  });

  it("goes on below the photos of a late library, and loads from the own one (PHOTOS-SHARE-116)", () => {
    const held = mergeTimeline(loaded(own, 3), [loaded(other, 1)], null);
    expect(ids(held)).toEqual(["own9", "other8"]);
    expect(held.next).toBe(1);
    const late = mergeTimeline(loaded(own, 3), [loaded(other, 1, { late: true })], null);
    expect(ids(late)).toEqual(["own9", "other8", "own7", "own5"]);
    expect(late.next).toBe(0);
    const ended = mergeTimeline(loaded(own, 4), [loaded(other, 1, { late: true })], null);
    expect(ids(ended)).toEqual(["own9", "other8", "own7", "own5", "own3"]);
    expect(ended.next).toBeNull();
  });

  it("keeps what the member sees when the late library joins, and asks for the rest of it first", () => {
    const joined = mergeTimeline(loaded(own, 4), [loaded(other, 1)], own[2]!);
    expect(ids(joined)).toEqual(["own9", "other8", "own7", "own5"]);
    expect(joined).toMatchObject({ next: 1, behind: true });
    const caughtUp = mergeTimeline(loaded(own, 4), [loaded(other, 3)], own[2]!);
    expect(ids(caughtUp)).toEqual(["own9", "other8", "own7", "other6", "own5", "other4"]);
    expect(caughtUp.behind).toBe(false);
  });
});
