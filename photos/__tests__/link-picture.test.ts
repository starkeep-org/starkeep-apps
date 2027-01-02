/**
 * The picture that a chat shows for a public link: which stored file it comes
 * from, how it looks, and that the cloud takes it. The pictures are real, and
 * `core-preview-picture.ts` is the cloud's own check.
 */
import { createHash } from "node:crypto";
import sharp, { type Color, type Sharp } from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STILL_LADDER, VIDEO_LADDER } from "@/photos-lib/ladder";
import { drawLinkPicture, makeLinkPicture } from "@/photos-lib/image-processing/link-picture";
import { checkPreviewPicture } from "./core-preview-picture";

const RED = { r: 200, g: 30, b: 30 };
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };
const plain = (width: number, height: number, background: Color, channels: 3 | 4 = 3) =>
  sharp({ create: { width, height, channels, background } });
const noise = (width: number, height: number, sigma = 90) =>
  plain(width, height, "#888").composite([
    { input: { create: { width, height, channels: 3, background: "#888", noise: { type: "gaussian", mean: 128, sigma } } } },
  ]);

/** Draws the picture, has the cloud's check read it, and answers what the check read. */
async function draw(source: Sharp | Buffer) {
  const bytes = (await drawLinkPicture(Buffer.isBuffer(source) ? source : await source.toBuffer()))!;
  const checked = checkPreviewPicture(bytes);
  if (!checked.ok) throw new Error(checked.message);
  const { format, width, height } = checked;
  return { bytes, format, width, height };
}

async function middlePixel(bytes: Buffer): Promise<number[]> {
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  const at = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels;
  return [...data.subarray(at, at + info.channels)];
}
const near = (seen: number[], wanted: number[]) =>
  wanted.forEach((value, i) => expect(Math.abs(seen[i]! - value), `channel ${i} of ${seen}`).toBeLessThan(12));

describe("the picture", () => {
  it.each([
    ["a stored preview", () => plain(1280, 960, RED).avif(), 1200, 900],
    ["an upright photo", () => plain(960, 1280, RED).avif(), 900, 1200],
    ["a photo that is smaller", () => plain(640, 480, RED).jpeg(), 640, 480],
    ["a panorama", () => plain(6000, 300, RED).jpeg(), 1200, 60],
    ["a photo in grey", () => plain(1280, 960, RED).greyscale().png(), 1200, 900],
    ["a photo in the colours of print", () => plain(1280, 960, RED).toColourspace("cmyk").jpeg(), 1200, 900],
    ["a photo with 16 bits for each colour", () => plain(1280, 960, RED).toColourspace("rgb16").png(), 1200, 900],
  ])("of %s is a JPEG that the cloud takes", async (_what, source, width, height) => {
    expect(await draw(source())).toMatchObject({ format: "jpeg", width, height });
  });

  it("carries no place, no camera and no colour profile, and keeps the colours", async () => {
    const source = await plain(1280, 960, RED)
      .withIccProfile("p3")
      .withExif({ IFD0: { Make: "Acme" }, IFD3: { GPSLatitude: "52/1 30/1 0/1" } })
      .jpeg()
      .toBuffer();
    expect(checkPreviewPicture(source).ok).toBe(false);
    const { bytes } = await draw(source);
    const { exif, icc, xmp, iptc } = await sharp(bytes).metadata();
    expect({ exif, icc, xmp, iptc }).toEqual({});
    near(await middlePixel(bytes), [RED.r, RED.g, RED.b]);
  });

  it("stands upright when the camera only noted that it was turned", async () => {
    const source = plain(1280, 960, RED).withMetadata({ orientation: 6 }).jpeg();
    expect(await draw(source)).toMatchObject({ width: 900, height: 1200 });
  });

  it("keeps a transparent ground (PHOTOS-SHARE-1112)", async () => {
    const logo = plain(1280, 1280, CLEAR, 4).composite([{ input: await plain(400, 400, RED).png().toBuffer() }]);
    for (const source of [logo.clone().png(), logo.clone().avif()]) {
      const { bytes, ...shape } = await draw(source);
      expect(shape).toEqual({ format: "png", width: 1200, height: 1200 });
      const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
      expect(info.channels).toBe(4);
      expect(data[3], "the corner's transparency").toBe(0);
      near(await middlePixel(bytes), [RED.r, RED.g, RED.b, 255]);
    }
  });

  it("is a JPEG for a photo whose transparency layer is solid", async () => {
    const solid = await noise(320, 240, 30).png().toBuffer();
    for (const source of [sharp(solid).ensureAlpha().png(), sharp(solid).ensureAlpha().avif({ quality: 60 })]) {
      expect((await draw(source)).format).toBe("jpeg");
    }
  });

  it("shrinks a transparent picture until it fits", async () => {
    const hole = await plain(200, 200, "#000").png().toBuffer();
    const cutOut = sharp(await noise(1280, 1280).ensureAlpha().png().toBuffer()).composite([{ input: hole, blend: "dest-out" }]);
    const { format, width } = await draw(cutOut.png());
    expect(format).toBe("png");
    expect([900, 600, 300]).toContain(width);
  });

  it("fits whatever a photo holds", async () => {
    const { format, width } = await draw(noise(1280, 1280).png());
    expect({ format, width }).toEqual({ format: "jpeg", width: 1200 });
  });
});

describe("the photo that the picture is made from", () => {
  const ID = "r1";
  /** The fingerprint of `files.original`. */
  let hash: string;
  const files: Record<string, Buffer> = {};
  let record: Record<string, unknown> | null;
  let original: () => Response;
  const asked: string[] = [];
  const requested: string[] = [];

  const size = (fidelity: number, placement = "here") => ({
    fidelity, role: "smaller", record_id: `s${fidelity}`, type: "image/avif", size_bytes: 1, placement,
    ...(placement === "missing" ? {} : { url: `https://files.test/${fidelity}` }),
  });
  const photo = (sizes: unknown[], type = "image/jpeg") => ({
    id: ID, type, mime_type: type, content_hash: hash, metadata: { width: 4000, height: 3000 },
    stand_ins: { category: "image", fidelity: 4000, status: "archivable", top: 2560, sizes },
  });
  const poster = (name: string, longEdge: number, file: string) => ({
    id: name, type: "image/jpeg", width: longEdge, height: longEdge, long_edge: longEdge,
    label_value: name, available_here: true, url: `https://files.test/${file}`,
  });
  const make = (cloud = false) =>
    makeLinkPicture({
      photoId: ID,
      cloud,
      signedFetch: async (path) => {
        requested.push(path);
        if (path.startsWith("/data/records?")) return Response.json({ records: record ? [record] : [] });
        if (path === `/data/records/${ID}/file-url`) return original();
        throw new Error(`unexpected request ${path}`);
      },
    });

  beforeEach(async () => {
    asked.length = requested.length = 0;
    original = () => Response.json({ url: "https://files.test/original" });
    const jpeg = await plain(1300, 975, RED).jpeg().toBuffer();
    for (const name of ["320", "400", "640", "1280", "2560", "4272", "original", "poster"]) files[name] = jpeg;
    hash = createHash("sha256").update(jpeg).digest("hex");
    vi.stubGlobal("fetch", async (url: string) => {
      const name = url.split("/").at(-1)!;
      asked.push(name);
      return files[name] ? new Response(new Uint8Array(files[name])) : new Response(null, { status: 403 });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is the stored preview just above the picture's size, with the photo's id", async () => {
    record = photo([size(400), size(1280), size(2560)]);
    const picture = (await make())!;
    expect(asked).toEqual(["1280"]);
    expect(picture).toMatchObject({ recordId: ID });
    expect(checkPreviewPicture(Buffer.from(picture.bytes, "base64")).ok).toBe(true);
  });

  it("is a larger preview, and then the original, when the best one is missing (PHOTOS-SHARE-1084)", async () => {
    record = photo([size(400), size(1280, "missing"), size(2560)]);
    await make();
    // A computer that just imported the photo: no preview yet, and no copy in the cloud.
    record = photo([size(400), size(1280, "missing")]);
    expect(await make()).not.toBeNull();
    expect(asked).toEqual(["2560", "original"]);
  });

  it("is nothing while a computer has neither a large preview nor the original", async () => {
    record = photo([size(400), size(1280, "missing")]);
    original = () => Response.json({ error: "AwaitingUpload" }, { status: 409 });
    expect(await make()).toBeNull();
    expect(asked).toEqual([]);
  });

  it("is nothing for a photo that nobody here can decode, or that is gone", async () => {
    files.original = Buffer.from("no picture");
    hash = createHash("sha256").update(files.original).digest("hex");
    record = photo([], "image/heic");
    expect(await make()).toBeNull();
    expect(asked).toEqual(["original"]);
    record = null;
    expect(await make()).toBeNull();
  });

  it("is the largest poster frame of a video, and never the video (PHOTOS-SHARE-1081)", async () => {
    const video = { id: ID, type: "video/mp4", mime_type: null, content_hash: hash };
    record = { ...video, variant_candidates: [poster("video-poster-720p", 1280, "poster"), poster("video-poster-thumb", 400, "400"), poster("video-skim", 2000, "skim")] };
    for (const cloud of [false, true]) {
      asked.length = 0;
      expect(await make(cloud)).not.toBeNull();
      expect(asked).toEqual(["poster"]);
    }
    record = video;
    expect(await make()).toBeNull();
  });

  describe("in the cloud", () => {
    const canonical = { ...size(4272), role: "canonical" };
    /** An original that stands for itself. The listing carries the address of its file. */
    const original = { ...size(4000), role: "original", type: "image/jpeg", url: "https://files.test/original" };

    it.each([
      ["the smallest that fills the picture", [size(320), size(640), size(1280), size(2560), canonical], "1280"],
      ["the one of 2,560 pixels at most", [size(640), size(2560), canonical], "2560"],
      ["the largest smaller one, and not the one of 4,272 pixels", [size(320), size(640), size(1280, "missing"), canonical], "640"],
      ["the largest smaller one, and not the original", [size(320), size(640), original], "640"],
      ["one whose file arrived", [size(640), { ...size(1280), url: undefined, awaiting_upload: true }], "640"],
    ])("is a stored copy: %s", async (_which, sizes, file) => {
      record = photo(sizes.map((s) => ({ ...s, placement: s.placement === "here" ? "cloud" : s.placement })));
      expect(await make(true)).toMatchObject({ recordId: ID });
      expect(asked).toEqual([file]);
      expect(requested.filter((path) => path.includes("file-url"))).toEqual([]);
    });

    it("is nothing without a stored copy, and the original stays unread (PHOTOS-SHARE-1125)", async () => {
      for (const sizes of [[], [original], [canonical], [size(1280, "missing")]]) {
        record = photo(sizes);
        expect(await make(true)).toBeNull();
      }
      expect(asked).toEqual([]);
      expect(requested.filter((path) => path.includes("file-url"))).toEqual([]);
    });
  });

  it("is never too large for the cloud when it is a poster frame", () => {
    const screen = STILL_LADDER.find((spec) => spec.sizeClass === "image-screen")!.maxLongEdge;
    const posters = VIDEO_LADDER.filter((spec) => spec.kind === "poster");
    expect(posters).not.toEqual([]);
    for (const spec of posters) expect(spec.maxLongEdge, spec.sizeClass).toBeLessThanOrEqual(screen);
  });

  it("fails when a file does not arrive, so that the caller knows of it", async () => {
    record = photo([size(1280)]);
    delete files["1280"];
    await expect(make()).rejects.toThrow("403");
  });
});
