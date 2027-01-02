/**
 * The picture that a chat app shows for a public link.
 *
 * A member's device makes the picture and sends it to the cloud with the link,
 * so no visitor starts a conversion. "Device" is the computer that runs Photos,
 * or the cloud function that only signed-in members reach.
 *
 * The cloud stores the bytes as they come and refuses a file that holds more
 * than a picture: a place, a camera, a text or a colour profile. The picture is
 * therefore drawn from bare pixels in sRGB.
 */

import { createHash } from "node:crypto";
import { STILL_LADDER, VIDEO_LADDER } from "../ladder";
import { ORIGINAL_RUNG, withStandInCandidates, type StandInRecord } from "../stand-in-candidates";
import { UndecodableError } from "./decode-errors";
import { decodeSource } from "./decode-source";
import type { PlatformDecoder } from "./platform-decoder";
import { DERIVED_LABEL_REF } from "./publish-renditions";

/** The largest file that the cloud takes. WhatsApp shows none above 600 KB. */
const MAX_BYTES = 600_000;

/** The long edge of a JPEG, and the first one that a PNG tries. Messages wants at least 900 pixels. */
const LONG_EDGE = 1_200;

/**
 * The long edge of the largest stored copy that the cloud function opens: the
 * ladder's largest size below the one that replaces an archived original.
 */
const CLOUD_SOURCE_MAX = Math.max(
  ...STILL_LADDER.filter((spec) => spec.role === "smaller").map((spec) => spec.maxLongEdge),
);

/** A PNG shrinks until it fits. Most logos fit at once, and a cut-out photo needs less. */
const PNG_LONG_EDGES = [LONG_EDGE, 900, 600, 300];

/** The first quality that fits wins. Photos fit at 75; the others are for noise. */
const JPEG_QUALITIES = [75, 50, 25];

/** What a device sends with a link, `bytes` as base64. */
export interface LinkPicture {
  readonly recordId: string;
  readonly bytes: string;
}

/**
 * `source` as a JPEG, or as a PNG when any pixel is transparent. Null when no
 * size and no quality fits.
 */
export async function drawLinkPicture(source: Uint8Array): Promise<Buffer | null> {
  const { default: sharp } = (await import("sharp")) as { default: typeof import("sharp").default };
  const { data, info } = await sharp(source)
    .autoOrient()
    .resize(LONG_EDGE, LONG_EDGE, { fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const drawn = () => sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } });

  if (hasTransparentPixel(data)) {
    for (const edge of PNG_LONG_EDGES) {
      const png = await drawn().resize(edge, edge, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
      if (png.length <= MAX_BYTES) return png;
    }
  }
  for (const quality of JPEG_QUALITIES) {
    const jpeg = await drawn().flatten({ background: "#ffffff" }).jpeg({ quality }).toBuffer();
    if (jpeg.length <= MAX_BYTES) return jpeg;
  }
  return null;
}

/** Looks at the pixels, because an ordinary photo can carry a transparency layer that is solid. */
function hasTransparentPixel(rgba: Uint8Array): boolean {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return true;
  return false;
}

/** The cloud turned a request away for a moment. The servers answer 503, and the page then tries again. */
export class CloudBusyError extends Error {}

function failure(what: string, status: number): Error {
  const Kind = [429, 503].includes(status) ? CloudBusyError : Error;
  return new Kind(`${what} answered ${status}`);
}

interface PhotoRecord extends StandInRecord {
  readonly content_hash: string;
}

const POSTERS: ReadonlySet<string> = new Set(
  VIDEO_LADDER.filter((spec) => spec.kind === "poster").map((spec) => spec.sizeClass),
);

/**
 * The stored copy to draw from: the smallest that fills the picture. Null on a
 * computer when only the original fills it. The cloud never reads an original,
 * and takes the largest smaller copy instead.
 */
function storedCopy(record: PhotoRecord, isVideo: boolean, cloud: boolean): string | null {
  const copies = (withStandInCandidates(record).variant_candidates ?? [])
    .filter((c) => c.url && (cloud ? c.long_edge <= CLOUD_SOURCE_MAX : c.available_here))
    .filter((c) => (isVideo ? POSTERS.has(c.label_value) : c.label_value !== ORIGINAL_RUNG))
    .sort((a, b) => a.long_edge - b.long_edge);
  const largest = copies.at(-1);
  if (isVideo) return largest?.url ?? null;
  const filling = copies.find((c) => c.long_edge >= LONG_EDGE);
  return (filling ?? (cloud ? largest : undefined))?.url ?? null;
}

async function readFile(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw failure("the file", res.status);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * The picture of one photo, or of a video's poster frame. Null when there is
 * nothing to draw it from.
 *
 * The cloud draws from a stored copy alone, even from a small one. A computer
 * takes no small copy, because the picture would stay small after the larger
 * copy arrives. It reads the original instead, and only with the content that
 * the record names: a computer links a watched file instead of copying it, so
 * after an edit the record's original reads the new content, which no album
 * holds under this id.
 *
 * Throws when a request fails, so that the caller can tell the two apart.
 */
export async function makeLinkPicture({
  signedFetch,
  photoId,
  cloud,
  platformDecoder,
}: {
  signedFetch: (path: string) => Promise<Response>;
  photoId: string;
  cloud: boolean;
  platformDecoder?: PlatformDecoder;
}): Promise<LinkPicture | null> {
  const query = new URLSearchParams({
    where: JSON.stringify({ id: photoId }),
    limit: "1",
    include: "metadata,stand-in-urls",
    variant: DERIVED_LABEL_REF,
  });
  const res = await signedFetch(`/data/records?${query}`);
  if (!res.ok) throw failure("the record", res.status);
  const record = ((await res.json()) as { records: PhotoRecord[] }).records[0];
  if (!record) return null;
  const type = record.mime_type ?? record.type ?? "";
  const isVideo = type.startsWith("video/");

  let source: Uint8Array;
  const stored = storedCopy(record, isVideo, cloud);
  if (stored !== null) {
    source = await readFile(stored);
  } else if (isVideo || cloud) {
    return null;
  } else {
    const original = await signedFetch(`/data/records/${encodeURIComponent(photoId)}/file-url`);
    if (!original.ok) {
      const why = failure("the file's address", original.status);
      if (why instanceof CloudBusyError) throw why;
      // The file is still on the device that took the photo.
      return null;
    }
    try {
      const { url } = (await original.json()) as { url: string };
      const file = await readFile(url);
      if (createHash("sha256").update(file).digest("hex") !== record.content_hash) return null;
      source = (await decodeSource(file, type, { platformDecoder })).bytes;
    } catch (err) {
      if (err instanceof UndecodableError) return null;
      throw err;
    }
  }
  const picture = await drawLinkPicture(source);
  return picture && { recordId: record.id, bytes: picture.toString("base64") };
}
