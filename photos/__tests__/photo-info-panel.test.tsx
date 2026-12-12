// @vitest-environment jsdom
/**
 * What the web info panel shows for one photo, from the record, the shared
 * image metadata row and the enriched fields, as the by-id route assembles them
 * with `photoRecordToAppImage` (PHOTOS-IMPORT-016, PHOTOS-IMPORT-017,
 * PHOTOS-IMPORT-023).
 *
 * The panel renders whole. Only the network is stubbed: the by-id route answers
 * with the assembled image, and every other request finds nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { PhotoInfoPanel } from "../src/photos-ui/components/viewer/photo-info-panel";
import { photoRecordToAppImage } from "../src/lib/photoRecordToAppImage";
import type { PhotoMetadataRow, PhotoRecord } from "../src/lib/data-server-client";
import { extractExif } from "../src/photos-lib/metadata/exif-reader";
import { exifColumnFacts } from "../src/photos-lib/metadata/exif-generator";
import type { AppImage } from "../src/photos-lib";
import { tiffWithExif } from "./tiff-fixture";

function record(overrides: Partial<PhotoRecord> = {}): PhotoRecord {
  return {
    id: "REC",
    type: "image/jpeg",
    mime_type: "image/jpeg",
    size_bytes: 1234,
    created_at: "2026-11-30T08:15:00.000Z",
    updated_at: "2026-11-30T08:15:00.000Z",
    sync_status: "synced",
    content_hash: "abc",
    object_storage_key: "common-data/image/ab/abc",
    original_filename: "photo.jpg",
    parent_id: null,
    ...overrides,
  };
}

/** The image the by-id route answers with in the current test. */
let assembled: AppImage | null = null;

beforeEach(() => {
  assembled = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (String(url).includes("/api/photos/REC")) {
        return new Response(JSON.stringify({ image: assembled }));
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Open the panel on the assembled image and let the by-id answer land. */
async function openPanel(image: AppImage): Promise<void> {
  assembled = image;
  render(<PhotoInfoPanel image={image} visible onClose={() => {}} />);
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
}

/** The value the panel prints beside `label`, or null when the row is absent. */
function rowValue(label: string): string | null {
  const labelCell = screen.queryByText(label, { selector: "span" });
  if (!labelCell) return null;
  return labelCell.nextElementSibling?.textContent ?? null;
}

describe("the web info panel", () => {
  // Expected to fail until STA-198 is fixed: the panel prints the moment in UTC,
  // "2026-04-04 16:29:21".
  it.fails("shows the date taken as the camera's clock showed it, at the offset the file records (PHOTOS-IMPORT-016)", async () => {
    // A machine in a zone neither UTC nor the photo's own, so neither the
    // stored instant nor the viewer's clock can pass for the camera's.
    const previousTz = process.env.TZ;
    process.env.TZ = "Asia/Tokyo";
    try {
      // A plain Uint8Array: under jsdom exifr does not take a Node Buffer for
      // a file and reads no tags at all.
      const exif = await extractExif(
        new Uint8Array(tiffWithExif({ dateTimeOriginal: "2026:04:04 10:29:21", offsetTimeOriginal: "-06:00" })),
      );
      const metadata: PhotoMetadataRow = { recordId: "REC", ...exifColumnFacts(exif) };
      await openPanel(photoRecordToAppImage(record(), metadata));
      expect(rowValue("Date taken")).toBe("2026-04-04 10:29:21");
    } finally {
      if (previousTz === undefined) delete process.env.TZ;
      else process.env.TZ = previousTz;
    }
  });

  // Expected to fail until STA-199 is fixed: the panel shows the date the photo
  // was added under "Date taken".
  it.fails("shows the date taken row with no value for a screenshot whose file states no time taken (PHOTOS-IMPORT-017)", async () => {
    const metadata: PhotoMetadataRow = { recordId: "REC", width: 1170, height: 2532, exif_present: false };
    await openPanel(photoRecordToAppImage(record({ original_filename: "Screenshot.png", mime_type: "image/png" }), metadata));
    expect(rowValue("Date taken")).toBe("");
  });

  // Expected to fail until STA-200 is fixed: the "Dimensions" row reads "0 × 0px".
  it.fails("shows the dimensions row with no value and no megapixels row for a photo whose size nobody read (PHOTOS-IMPORT-023)", async () => {
    await openPanel(
      photoRecordToAppImage(record({ original_filename: "IMG_0042.HEIC", type: "image/heic", mime_type: "image/heic" }), null),
    );
    expect(rowValue("Dimensions")).toBe("");
    expect(rowValue("Megapixels")).toBeNull();
  });
});
