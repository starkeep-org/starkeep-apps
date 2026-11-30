/**
 * Which file "Share" sends for a photo or a video (PHOTOS-MOB-090, 091, 094, 095).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createDataRecord, createHLCClock, type DataRecord } from "@starkeep/protocol-primitives";
import { MockDatabaseAdapter } from "@starkeep/storage-adapter";
import {
  chooseStillSource,
  chooseVideoSource,
  loadSendSources,
  MAX_SENT_VIDEO_BYTES,
  SEND_LONG_EDGE,
} from "../src/photos/send-source";

const clock = createHLCClock({ nodeId: "phone" });

const at = (longEdge: number, here = true) => ({
  longEdge,
  mimeType: "image/avif",
  uri: here ? `file:///s/${longEdge}.avif` : null,
});

describe("chooseStillSource", () => {
  it("sends the 1280-pixel stand-in", () => {
    expect(SEND_LONG_EDGE).toBe(1280);
    expect(chooseStillSource([at(320), at(1280), at(2560), at(640)])?.uri).toBe("file:///s/1280.avif");
  });

  it("sends the largest stand-in below 1280 when the phone lacks 1280", () => {
    expect(chooseStillSource([at(320), at(640), at(2560)])?.uri).toBe("file:///s/640.avif");
  });

  it("sends the smallest stand-in above 1280 when nothing below is here", () => {
    expect(chooseStillSource([at(4272), at(2560)])?.uri).toBe("file:///s/2560.avif");
  });

  it("ignores stand-ins whose bytes are not on the phone", () => {
    expect(chooseStillSource([at(1280, false), at(640, false), at(2560)])?.uri).toBe(
      "file:///s/2560.avif",
    );
  });

  it("has nothing to send when no stand-in is here", () => {
    expect(chooseStillSource([at(1280, false)])).toBeNull();
    expect(chooseStillSource([])).toBeNull();
  });

  it("sends the stand-in's own type", () => {
    expect(chooseStillSource([{ longEdge: 1280, mimeType: "image/webp", uri: "file:///x" }])).toEqual({
      uri: "file:///x",
      mimeType: "image/webp",
    });
  });
});

describe("chooseVideoSource", () => {
  const video = (sizeBytes: number, uri: string | null = "content://media/external/video/media/1") => ({
    uri,
    sizeBytes,
    mimeType: "video/mp4",
  });

  it("sends an original that is here and within the limit", () => {
    expect(chooseVideoSource(video(40 * 1024 * 1024))).toEqual({
      uri: "content://media/external/video/media/1",
      mimeType: "video/mp4",
    });
    expect(chooseVideoSource(video(MAX_SENT_VIDEO_BYTES))).not.toBeNull();
  });

  it("sends nothing for an original one byte over the limit", () => {
    expect(chooseVideoSource(video(MAX_SENT_VIDEO_BYTES + 1))).toBeNull();
  });

  it("sends nothing for an original that is not on the phone", () => {
    expect(chooseVideoSource(video(1024, null))).toBeNull();
  });
});

describe("loadSendSources", () => {
  let database: MockDatabaseAdapter;
  const held = new Set<string>();
  let seq = 0;
  const uriFor = (key: string) => (held.has(key) ? `file:///objects/${key}` : null);

  beforeEach(async () => {
    database = new MockDatabaseAdapter();
    await database.init();
    held.clear();
  });

  async function original(type: string, sizeBytes: number, here: boolean): Promise<DataRecord> {
    seq += 1;
    const record = createDataRecord(
      {
        type,
        originAppId: "photos",
        contentHash: String(seq).padStart(64, "0"),
        objectStorageKey: `orig-${seq}`,
        sizeBytes,
        originalFilename: `f-${seq}`,
      },
      clock,
    );
    await database.put(record);
    if (here) held.add(record.objectStorageKey!);
    return record;
  }

  async function standIn(parent: DataRecord, longEdge: number, here: boolean): Promise<void> {
    seq += 1;
    const record = createDataRecord(
      {
        type: "image/avif",
        originAppId: "photos",
        parentId: parent.id,
        contentHash: String(seq).padStart(64, "1"),
        objectStorageKey: `si-${longEdge}-${seq}`,
        sizeBytes: longEdge * 100,
        originalFilename: null,
        standInRole: "smaller",
        fidelity: longEdge,
      },
      clock,
    );
    await database.put(record);
    if (here) held.add(record.objectStorageKey!);
  }

  it("answers each record of a page, and leaves out the ones with nothing to send", async () => {
    const photo = await original("image/jpeg", 4_000_000, true);
    await standIn(photo, 640, true);
    await standIn(photo, 1280, true);
    const bare = await original("image/jpeg", 4_000_000, true);
    const clip = await original("video/mp4", 10_000_000, true);
    const big = await original("video/mp4", MAX_SENT_VIDEO_BYTES + 1, true);
    const away = await original("video/mp4", 10_000_000, false);

    const sources = await loadSendSources({ database, localFileUriFor: uriFor }, [
      photo,
      bare,
      clip,
      big,
      away,
    ]);

    expect(sources.get(photo.id)?.uri).toMatch(/si-1280-/);
    expect(sources.get(photo.id)?.mimeType).toBe("image/avif");
    // A photo's original never goes out, even when it is here.
    expect(sources.has(bare.id)).toBe(false);
    expect(sources.get(clip.id)).toEqual({ uri: `file:///objects/${clip.objectStorageKey}`, mimeType: "video/mp4" });
    expect(sources.has(big.id)).toBe(false);
    expect(sources.has(away.id)).toBe(false);
  });
});
