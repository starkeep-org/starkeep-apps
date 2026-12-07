/**
 * Whether a surface has a file it can show for a record. A record with none
 * stays out of the grid, so no placeholder stands in for a file that is not
 * there (PHOTOS-SHARE-065, PHOTOS-SHARE-066, PHOTOS-MOBSYNC-026).
 */
import { describe, expect, it } from "vitest";
import { hasLoadableFile, type LoadabilityFacts } from "../src/photos-lib/loadable";
import type { WireStandInSize } from "../src/photos-lib/stand-in-candidates";

function size(over: Partial<WireStandInSize> = {}): WireStandInSize {
  return {
    fidelity: 640,
    role: "smaller",
    record_id: "small",
    type: "image/webp",
    size_bytes: 1000,
    placement: "cloud",
    ...over,
  };
}

function photo(over: Partial<LoadabilityFacts> & { sizes?: WireStandInSize[] } = {}): LoadabilityFacts {
  const { sizes, ...rest } = over;
  return {
    id: "p1",
    type: "image/jpeg",
    mime_type: "image/jpeg",
    availability: { state: "instant" },
    ...(sizes
      ? {
          stand_ins: {
            category: "image",
            fidelity: 4032,
            status: "archivable",
            top: 2560,
            sizes,
          },
        }
      : {}),
    ...rest,
  };
}

describe("in the cloud", () => {
  it("finds no file for a photo whose original and sizes all await upload", () => {
    const record = photo({
      availability: { state: "awaiting-upload" },
      sizes: [size({ awaiting_upload: true }), size({ fidelity: 2560, role: "canonical", awaiting_upload: true })],
    });
    expect(hasLoadableFile(record, true)).toBe(false);
  });

  it("shows a photo once one size has reached the cloud", () => {
    const record = photo({
      availability: { state: "awaiting-upload" },
      sizes: [size(), size({ fidelity: 2560, role: "canonical", awaiting_upload: true })],
    });
    expect(hasLoadableFile(record, true)).toBe(true);
  });

  it("shows a photo whose original has reached the cloud, while its sizes are still coming", () => {
    const record = photo({ sizes: [size({ awaiting_upload: true })] });
    expect(hasLoadableFile(record, true)).toBe(true);
  });

  it("finds no file for a HEIC photo whose previews are still uploading, though its original arrived", () => {
    const record = photo({
      type: "image/heic",
      mime_type: "image/heic",
      sizes: [size({ awaiting_upload: true })],
    });
    expect(hasLoadableFile(record, true)).toBe(false);
  });

  it("shows a HEIC photo no device made previews for, so it can say it cannot be displayed", () => {
    const record = photo({ type: "image/heic", mime_type: "image/heic", sizes: [] });
    expect(hasLoadableFile(record, true)).toBe(true);
  });

  it("shows a photo when the server reported no presence", () => {
    expect(hasLoadableFile(photo({ availability: undefined }), true)).toBe(true);
  });
});

describe("on the computer", () => {
  it("finds no file for a photo with no file on the computer", () => {
    const record = photo({ availability: { state: "absent" }, sizes: [size({ placement: "cloud" })] });
    expect(hasLoadableFile(record, false)).toBe(false);
  });

  it("shows a photo whose small preview is on the computer", () => {
    const record = photo({ availability: { state: "absent" }, sizes: [size({ placement: "here" })] });
    expect(hasLoadableFile(record, false)).toBe(true);
  });

  it("shows a photo whose original is on the computer", () => {
    expect(hasLoadableFile(photo({ sizes: [size({ placement: "cloud" })] }), false)).toBe(true);
  });

  it("shows a HEIC original on the computer, which can make its own previews", () => {
    const record = photo({ type: "image/heic", mime_type: "image/heic", sizes: [size({ placement: "missing" })] });
    expect(hasLoadableFile(record, false)).toBe(true);
  });
});
