/**
 * What "Share" asks the share sheet for (PHOTOS-MOB-093, 095, 096).
 */
import { describe, expect, it } from "vitest";
import { createDataRecord, createHLCClock, type DataRecord } from "@starkeep/protocol-primitives";
import {
  buildShareRequest,
  displayNameFor,
  shareActions,
  STRIP_NEIGHBORS,
  stripWindow,
  type ShareCandidate,
} from "../src/photos/share-request";
import type { SendSource } from "../src/photos/send-source";

const clock = createHLCClock({ nodeId: "phone" });
let seq = 0;

function record(type: string, name: string | null = null): DataRecord {
  seq += 1;
  return createDataRecord(
    {
      type,
      originAppId: "photos",
      contentHash: String(seq).padStart(64, "0"),
      objectStorageKey: `k-${seq}`,
      sizeBytes: 5_000,
      originalFilename: name,
    },
    clock,
  );
}

const candidate = (r: DataRecord, paintedUri: string | null = null): ShareCandidate => ({ record: r, paintedUri });
const avif = (r: DataRecord): [string, SendSource] => [r.id, { uri: `file:///${r.id}.avif`, mimeType: "image/avif" }];

describe("stripWindow", () => {
  it("offers up to 50 neighbors on each side", () => {
    const page = Array.from({ length: 200 }, (_, i) => i);
    const { items, at } = stripWindow(page, 100);
    expect(items).toHaveLength(2 * STRIP_NEIGHBORS + 1);
    expect(items[at]).toBe(100);
    expect(items[0]).toBe(50);
  });

  it("stops at the ends of the page", () => {
    const page = [0, 1, 2, 3];
    expect(stripWindow(page, 1)).toEqual({ items: page, at: 1 });
  });
});

describe("buildShareRequest", () => {
  it("opens the sheet on the open photo, with its sendable neighbors in order", () => {
    const a = record("image/jpeg", "a.jpg");
    const bare = record("image/jpeg", "bare.jpg");
    const b = record("image/jpeg", "IMG_0042.jpg");
    const c = record("image/jpeg", "c.jpg");
    const sources = new Map([avif(a), avif(b), avif(c)]);
    const request = buildShareRequest([a, bare, b, c].map((r) => candidate(r)), 2, sources, shareActions({ links: true, albums: true }));
    expect(request.kind).toBe("sheet");
    if (request.kind !== "sheet") return;
    expect(request.items.map((i) => i.recordId)).toEqual([a.id, b.id, c.id]);
    expect(request.focused).toBe(1);
    expect(request.items[1]).toMatchObject({
      uri: `file:///${b.id}.avif`,
      mimeType: "image/avif",
      displayName: "IMG_0042.avif",
      previewUri: null,
    });
    expect(request.actions.map((x) => x.label)).toEqual(["Create link", "Add to album"]);
  });

  it("shows a video in the strip by its poster", () => {
    const v = record("video/mp4", "clip.mp4");
    const sources = new Map<string, SendSource>([[v.id, { uri: "content://media/1", mimeType: "video/mp4" }]]);
    const request = buildShareRequest([candidate(v, "file:///poster.jpg")], 0, sources, []);
    if (request.kind !== "sheet") throw new Error(request.kind);
    expect(request.items[0]).toMatchObject({
      displayName: "clip.mp4",
      sizeBytes: 5_000,
      previewUri: "file:///poster.jpg",
      previewMimeType: "image/jpeg",
    });
  });

  it("names no preview for a video that has no poster yet, rather than the video itself", () => {
    // The viewer paints a poster-less video from its own file. Labelled a
    // JPEG, that file left the strip's card blank on the emulator.
    const v = record("video/mp4", "clip.mp4");
    const own = "content://media/external/video/media/28?requireOriginal=1";
    const sources = new Map<string, SendSource>([[v.id, { uri: own, mimeType: "video/mp4" }]]);
    const request = buildShareRequest([{ record: v, paintedUri: own, ownUri: own }], 0, sources, []);
    if (request.kind !== "sheet") throw new Error(request.kind);
    expect(request.items[0]).toMatchObject({ previewUri: null, previewMimeType: null });
  });

  it("sends a video with nothing to send to its link screen", () => {
    const v = record("video/mp4");
    expect(buildShareRequest([candidate(v)], 0, new Map(), [])).toEqual({ kind: "link", recordId: v.id });
  });

  it("has nothing to share for a photo with no preview on the phone", () => {
    const p = record("image/jpeg");
    expect(buildShareRequest([candidate(p)], 0, new Map(), [])).toEqual({ kind: "nothing" });
  });
});

describe("shareActions", () => {
  it("leaves out a button the phone cannot offer", () => {
    expect(shareActions({ links: false, albums: true }).map((a) => a.id)).toEqual(["add-to-album"]);
  });
});

describe("displayNameFor", () => {
  it("keeps the original's name with the sent file's extension", () => {
    expect(displayNameFor(record("image/jpeg", "IMG_1.HEIC"), "image/avif")).toBe("IMG_1.avif");
    expect(displayNameFor(record("image/jpeg", "noext"), "image/avif")).toBe("noext.avif");
    expect(displayNameFor(record("video/mp4", "v.mp4"), "video/mp4")).toBe("v.mp4");
  });

  it("names a record with no original name after its id", () => {
    const r = record("image/jpeg", null);
    expect(displayNameFor(r, "image/avif")).toBe(`photo-${r.id.slice(-8)}.avif`);
  });
});
