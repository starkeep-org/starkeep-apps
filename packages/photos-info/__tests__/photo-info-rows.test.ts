import { afterEach, describe, expect, it, vi } from "vitest";
import { dayTaken, formatDateTaken, photoInfoRows } from "../src/index";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("photoInfoRows", () => {
  it("lists every known fact in the panel's order", () => {
    vi.stubEnv("TZ", "UTC");
    const rows = photoInfoRows({
      originalFilename: "PXL_1.jpg",
      title: "Beach",
      width: 4000,
      height: 3000,
      mimeType: "image/jpeg",
      sizeBytes: 2 * 1024 * 1024,
      dateTaken: "2026-10-19T12:34:56.000Z",
      cameraMake: "Google",
      cameraModel: "Pixel 5",
      fNumber: 1.7,
      exposureTime: "1/120",
      iso: 100,
      lensModel: "Main",
      orientation: 6,
      gpsLat: 47.1234567,
      gpsLon: -122.7654321,
    });
    expect(rows.map((row) => row.label)).toEqual([
      "Filename",
      "Title",
      "Dimensions",
      "Megapixels",
      "MIME type",
      "File size",
      "Date taken",
      "Camera",
      "Aperture",
      "Exposure",
      "ISO",
      "Lens",
      "Orientation",
      "Location",
    ]);
    expect(rows.find((row) => row.label === "Date taken")?.value).toBe("2026-10-19 12:34:56");
    expect(rows.find((row) => row.label === "Location")?.value).toBe("47.12346, -122.76543");
  });

  it("leaves out every row whose value is unknown", () => {
    const rows = photoInfoRows({
      originalFilename: "PXL_2.jpg",
      width: null,
      height: null,
      mimeType: "image/jpeg",
      sizeBytes: 1000,
      dateTaken: null,
    });
    expect(rows.map((row) => row.label)).toEqual(["Filename", "MIME type", "File size"]);
  });
});

describe("photoInfoRows with keepCoreRows", () => {
  it("keeps the five core rows with a blank value when unknown", () => {
    // The web app's panel showed these rows for every photo, filled or not.
    const rows = photoInfoRows(
      {
        originalFilename: "IMG_1.jpg",
        width: 4000,
        height: 3000,
        mimeType: "",
        sizeBytes: null,
        dateTaken: "",
      },
      { keepCoreRows: true },
    );
    expect(rows).toEqual([
      { label: "Filename", value: "IMG_1.jpg" },
      { label: "Dimensions", value: "4000 × 3000px" },
      { label: "Megapixels", value: "12.0 MP" },
      { label: "MIME type", value: "" },
      { label: "File size", value: "" },
      { label: "Date taken", value: "" },
    ]);
  });

  it("still leaves out an unknown row that is not a core row", () => {
    const rows = photoInfoRows(
      {
        originalFilename: null,
        title: "",
        width: null,
        height: null,
        mimeType: null,
        sizeBytes: null,
        dateTaken: null,
        cameraMake: null,
        iso: null,
      },
      { keepCoreRows: true },
    );
    expect(rows.map((row) => row.label)).toEqual([
      "Filename",
      "Dimensions",
      "MIME type",
      "File size",
      "Date taken",
    ]);
  });
});

describe("formatDateTaken and dayTaken", () => {
  it.each([
    ["the day before in UTC", "Asia/Tokyo", "2026-03-03T23:00:00.000Z", "2026-03-04 08:00:00"],
    ["the day after in UTC", "America/New_York", "2026-11-24T02:30:00.000Z", "2026-11-23 21:30:00"],
    ["the same day in UTC", "UTC", "2026-10-19T12:34:56.000Z", "2026-10-19 12:34:56"],
    ["the last second before the clocks go forward", "America/New_York", "2026-03-08T06:59:59.000Z", "2026-03-08 01:59:59"],
    ["the first second after the clocks go forward", "America/New_York", "2026-03-08T07:00:00.000Z", "2026-03-08 03:00:00"],
    ["01:30 before the clocks go back", "America/New_York", "2026-11-01T05:30:00.000Z", "2026-11-01 01:30:00"],
    ["01:30 after the clocks go back", "America/New_York", "2026-11-01T06:30:00.000Z", "2026-11-01 01:30:00"],
  ])("prints a moment on the viewer's clock: %s", (_case, zone, stored, shown) => {
    vi.stubEnv("TZ", zone);
    expect(formatDateTaken(stored)).toBe(shown);
    expect(dayTaken(stored)).toBe(shown.slice(0, 10));
  });

  it("reads a stored text that names no zone as UTC, not as the viewer's time", () => {
    vi.stubEnv("TZ", "America/New_York");
    expect(formatDateTaken("2026-09-07 00:16:28")).toBe("2026-09-06 20:16:28");
    expect(formatDateTaken("2026-09-07T00:16:28.123")).toBe("2026-09-06 20:16:28");
  });

  it("leaves a date without a time, and a text it cannot read, as they are", () => {
    vi.stubEnv("TZ", "America/New_York");
    expect(formatDateTaken("2026-01-02")).toBe("2026-01-02");
    expect(dayTaken("2026-01-02")).toBe("2026-01-02");
    expect(formatDateTaken("not a date")).toBe("not a date");
  });
});
