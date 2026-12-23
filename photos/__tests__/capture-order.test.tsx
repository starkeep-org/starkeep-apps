// @vitest-environment jsdom
/**
 * The library's one order, asserted on both sides of it.
 *
 * The server cuts each page of `/data/records` in this order and the grid
 * displays what arrives, so the two agreeing is what makes a page a *slice* of
 * the library rather than a sample of it. A test that only checked the
 * comparator would pass while the route asked for something else, so the
 * parameter and the comparator are pinned together here.
 */
import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import {
  emptyExif,
  exifColumnFacts,
  parseExifDate,
  parseExifOffsetMinutes,
} from "../src/photos-lib/metadata/exif-generator";
import { photoRecordToAppImage } from "../src/lib/photoRecordToAppImage";
import type { PhotoMetadataRow, PhotoRecord } from "../src/lib/data-server-client";
import {
  captureKey,
  compareCaptureOrder,
  LIBRARY_ORDER,
  type AppImage,
} from "../src/photos-lib/client";
import { PhotoGrid } from "../src/photos-ui/components/grid/photo-grid";

// The grid observes a sentinel to ask for the next page. jsdom has no
// IntersectionObserver, and this suite is about section order rather than
// paging, so a stub that observes nothing is the whole requirement.
beforeAll(() => {
  globalThis.IntersectionObserver = class {
    observe(): void {}
    disconnect(): void {}
    unobserve(): void {}
  } as unknown as typeof IntersectionObserver;
});

afterEach(cleanup);

function image(over: Partial<AppImage> & { id: string }): AppImage {
  return {
    mimeType: "image/jpeg",
    objectStorageKey: `objects/${over.id}`,
    sizeBytes: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    parentId: null,
    derivedKind: null,
    variants: {},
    thumbHash: null,
    width: 100,
    height: 100,
    exif: {
      capturedAt: null,
      cameraMake: null,
      cameraModel: null,
      fNumber: null,
      exposureTime: null,
      iso: null,
      lensModel: null,
      gpsLat: null,
      gpsLon: null,
      orientation: null,
      present: null,
    },
    originalFilename: `${over.id}.jpg`,
    effectiveDateTaken: over.exif?.capturedAt ?? "2026-01-01T00:00:00.000Z",
    ...over,
  } as AppImage;
}

function captured(id: string, capturedAt: string, createdAt = "2026-01-01T00:00:00.000Z"): AppImage {
  return image({
    id,
    createdAt,
    exif: { ...image({ id }).exif, capturedAt },
    effectiveDateTaken: capturedAt,
  });
}

function uncaptured(id: string, createdAt: string): AppImage {
  return image({ id, createdAt, effectiveDateTaken: createdAt });
}

const sorted = (images: AppImage[]) => [...images].sort(compareCaptureOrder).map((i) => i.id);

describe("the library's order", () => {
  // The comparator exists to mirror this string. Two places state the order and
  // only one of them is sent over the wire, so the pin is the test.
  it("is the order the route asks the data server for", () => {
    expect(LIBRARY_ORDER).toBe("captured_at.desc,created_at.desc");
  });

  it("puts the newest capture first", () => {
    const older = captured("older", "2020-05-05T00:00:00.000Z");
    const newer = captured("newer", "2026-05-05T00:00:00.000Z");
    expect(sorted([older, newer])).toEqual(["newer", "older"]);
  });

  // Nulls last, matching the convention `/data/records` fixes on every ordering
  // key. A record whose capture time is unknown has no place among the ones
  // whose capture time is known, and putting it there by its import date is
  // exactly the divergence that would make a continued page arrive out of
  // order.
  it("puts records with no capture time last, however recently they arrived", () => {
    const old = captured("old", "1999-01-01T00:00:00.000Z");
    const justImported = uncaptured("just-imported", "2026-09-11T00:00:00.000Z");
    expect(sorted([justImported, old])).toEqual(["old", "just-imported"]);
  });

  it("orders the no-capture block by import time, newest first", () => {
    const earlier = uncaptured("earlier", "2026-09-01T00:00:00.000Z");
    const later = uncaptured("later", "2026-09-11T00:00:00.000Z");
    expect(sorted([earlier, later])).toEqual(["later", "earlier"]);
  });

  // The id tiebreaker the query parser appends to every ordering, and it runs
  // ascending — so two frames of one exposure come back in a stable order
  // rather than whichever the engine happened to return.
  it("breaks a tie on id, ascending", () => {
    const b = captured("bbb", "2026-05-05T00:00:00.000Z");
    const a = captured("aaa", "2026-05-05T00:00:00.000Z");
    expect(sorted([b, a])).toEqual(["aaa", "bbb"]);
  });

  // The one key the data server cannot apply: it lives in Photos' own syncable
  // table, which the records query cannot join.
  it("lets a corrected date move a photo", () => {
    const corrected = {
      ...captured("corrected", "2026-05-05T00:00:00.000Z"),
      dateTakenOverride: "1999-01-01T00:00:00.000Z",
    };
    const other = captured("other", "2020-01-01T00:00:00.000Z");
    expect(captureKey(corrected)).toBe("1999-01-01T00:00:00.000Z");
    expect(sorted([corrected, other])).toEqual(["other", "corrected"]);
  });
});

describe("date sections", () => {
  afterEach(() => vi.restoreAllMocks());

  // The failure this replaced: the grid sorted its day keys, so a page ordered
  // by the server was re-ordered on arrival and a later page could open a
  // section belonging above one already on screen.
  it("follows the order the page arrived in rather than sorting the days", () => {
    withMeasuredWidth();
    render(
      <PhotoGrid
        images={[
          captured("a", "2026-09-10T12:00:00.000Z"),
          captured("b", "2026-09-09T12:00:00.000Z"),
          uncaptured("c", "2026-09-11T12:00:00.000Z"),
        ]}
        loading={false}
        hasMore={false}
        onSelect={() => {}}
        onLoadMore={() => {}}
        groupByDate
      />,
    );
    const headings = screen.getAllByText(/2026/).map((el) => el.textContent);
    // The no-capture record's own heading is PHOTOS-LIB-014's subject, asserted
    // below; here only its place matters: last, not hoisted by a key sort.
    expect(headings.slice(0, 2)).toEqual(["September 10, 2026", "September 9, 2026"]);
    expect(sectionHeadings()).toEqual(["September 10, 2026", "September 9, 2026", headingOf("c")]);
    expect(headingOf("c")).not.toBe(headingOf("a"));
    expect(headingOf("c")).not.toBe(headingOf("b"));
  });
});

// The grid lays out its rows only once it has measured a width, and jsdom
// measures every element as zero wide.
function withMeasuredWidth(): void {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    width: 1200,
    height: 800,
    top: 0,
    left: 0,
    right: 1200,
    bottom: 800,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

/** The headings in the order the grid shows them, one per date section. */
function sectionHeadings(): string[] {
  const seen: string[] = [];
  for (const tile of document.querySelectorAll("[data-record-id]")) {
    const text = headingOf(tile.getAttribute("data-record-id")!);
    if (seen.at(-1) !== text) seen.push(text);
  }
  return seen;
}

/**
 * The text of the heading that the tile for `id` sits under: a date section is
 * a text-only heading followed by the section's rows.
 */
function headingOf(id: string): string {
  let node = document.querySelector(`[data-record-id="${id}"]`);
  if (!node) throw new Error(`no tile for ${id}`);
  while (node) {
    const before: Element | null = node.previousElementSibling;
    if (before && before.childElementCount === 0 && before.textContent) return before.textContent;
    node = node.parentElement;
  }
  throw new Error(`no heading above ${id}`);
}

function record(id: string, createdAt: string): PhotoRecord {
  return {
    id,
    type: "image",
    mime_type: "image/jpeg",
    size_bytes: 1,
    created_at: createdAt,
    updated_at: createdAt,
    sync_status: "synced",
    content_hash: id,
    object_storage_key: `common-data/image/${id}`,
    original_filename: `${id}.jpg`,
    parent_id: null,
  };
}

/**
 * A library photo from a file whose EXIF records a capture time and its offset,
 * read the way `extractExif` reads the two tags. exifr finds no tags under
 * jsdom, so the raw tag values stand in for the file's bytes.
 */
function photoFromFile(id: string, dateTimeOriginal: string, offsetTimeOriginal: string): AppImage {
  const offset = parseExifOffsetMinutes(offsetTimeOriginal);
  if (offset === null) throw new Error(`bad offset ${offsetTimeOriginal}`);
  const exif = { ...emptyExif(), dateTakenRaw: parseExifDate(dateTimeOriginal, offset) };
  const metadata = { recordId: id, width: 100, height: 100, ...exifColumnFacts(exif) } as PhotoMetadataRow;
  return photoRecordToAppImage(record(id, "2026-12-01T10:00:00.000Z"), metadata);
}

/** Renders the grid with "Date headings" on, in a browser that runs on `zone`. */
function renderGridIn(zone: string, images: AppImage[]): void {
  vi.stubEnv("TZ", zone);
  withMeasuredWidth();
  render(
    <PhotoGrid
      images={images}
      loading={false}
      hasMore={false}
      onSelect={() => {}}
      onLoadMore={() => {}}
      groupByDate
    />,
  );
}

describe("the day a photo sits under", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("puts an evening photo under the day it was taken where the member lives (PHOTOS-LIB-012)", () => {
    const evening = photoFromFile("evening", "2026:11:23 21:30:00", "-05:00");
    renderGridIn("America/New_York", [evening]);
    expect(headingOf("evening")).toBe("November 23, 2026");
  });

  it("puts a photo taken in another zone under the day it was in the viewer's zone (PHOTOS-LIB-013)", () => {
    const tokyo = photoFromFile("tokyo", "2026:03:04 08:00:00", "+09:00");
    renderGridIn("America/New_York", [tokyo]);
    expect(headingOf("tokyo")).toBe("March 3, 2026");
  });

  it("puts a morning photo under the viewer's day where that day starts before the UTC day", () => {
    const morning = photoFromFile("morning", "2026:03:04 08:00:00", "+09:00");
    renderGridIn("Asia/Tokyo", [morning]);
    expect(headingOf("morning")).toBe("March 4, 2026");
  });

  it("keeps one heading for each day around the night the clocks go back", () => {
    // New York left daylight time at 02:00 on 1 November 2026, so that day
    // lasts 25 hours: 04:00Z on the 1st to 05:00Z on the 2nd.
    renderGridIn("America/New_York", [
      photoFromFile("next-day", "2026:11:02 00:00:00", "-05:00"),
      photoFromFile("last-minute", "2026:11:01 23:59:00", "-05:00"),
      photoFromFile("second-0130", "2026:11:01 01:30:00", "-05:00"),
      photoFromFile("first-0130", "2026:11:01 01:30:00", "-04:00"),
      photoFromFile("day-before", "2026:10:31 23:59:00", "-04:00"),
    ]);
    expect(sectionHeadings()).toEqual(["November 2, 2026", "November 1, 2026", "October 31, 2026"]);
    expect(screen.getAllByText("November 1, 2026")).toHaveLength(1);
    expect(headingOf("last-minute")).toBe("November 1, 2026");
    expect(headingOf("first-0130")).toBe("November 1, 2026");
  });

  it("names a day whose midnight the clocks skip", () => {
    // Santiago went from 00:00 to 01:00 on 6 September 2026.
    renderGridIn("America/Santiago", [photoFromFile("spring", "2026:09:06 01:00:00", "-03:00")]);
    expect(headingOf("spring")).toBe("September 6, 2026");
  });

  // STA-199: a photo with no date taken falls back to the day it was added, so
  // that day's heading opens a second time at the end of the library.
  it.fails("puts photos with no date taken under their own heading at the end (PHOTOS-LIB-014)", () => {
    const taken = photoFromFile("taken", "2026:11:24 12:00:00", "+00:00");
    const screenshot = photoRecordToAppImage(record("screenshot", "2026-11-24T15:00:00.000Z"), {
      recordId: "screenshot",
      width: 100,
      height: 100,
    } as PhotoMetadataRow);
    renderGridIn("UTC", [taken, screenshot]);
    expect(headingOf("screenshot")).toMatch(/unknown/i);
    expect(screen.getAllByText("November 24, 2026")).toHaveLength(1);
    expect(sectionHeadings()).toEqual(["November 24, 2026", headingOf("screenshot")]);
  });
});
