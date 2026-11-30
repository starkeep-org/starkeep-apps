/**
 * Which file the phone sends to another app for a photo or a video.
 *
 * "Share" hands Android's share sheet one file per item. The rule answers from
 * what the phone already holds and never touches the network: sending never
 * downloads anything, so a photo sends a preview already here, and a video
 * sends its original only when the original is here.
 *
 * ## Photos
 *
 * 1. The 1280-pixel stand-in, `image-medium`.
 * 2. Otherwise the largest stand-in below 1280.
 * 3. Otherwise the smallest stand-in above 1280.
 *
 * A photo's original never goes out. The stand-in goes as stored, with its own
 * type, which on a phone-derived library is AVIF. STA-122 revisits the format.
 *
 * ## Videos
 *
 * The original, when it sits on this phone and weighs at most
 * {@link MAX_SENT_VIDEO_BYTES}. Any other video has nothing to send, and
 * "Share" offers its link instead.
 */

import { typeCategory, type DataRecord, type StarkeepId } from "@starkeep/protocol-primitives";
import { loadStandInsForPage, type DatabaseAdapter } from "@starkeep/storage-adapter";
import { STILL_LADDER } from "@starkeep/photos-ladder";

/** The long edge a sent photo aims for: `image-medium`'s. */
export const SEND_LONG_EDGE = STILL_LADDER.find((spec) => spec.sizeClass === "image-medium")!.maxLongEdge;

/**
 * The largest video original the phone sends as a file. A guess to tune on a
 * device: messaging apps refuse or recompress far smaller files, and a larger
 * one ties up the share for long enough to look broken.
 */
export const MAX_SENT_VIDEO_BYTES = 100 * 1024 * 1024;

/** One file to send. */
export interface SendSource {
  /** A `file://` or `content://` URI the share module can open. */
  readonly uri: string;
  readonly mimeType: string;
}

/** A stand-in of a photo, as the rule sees it. */
export interface StillCandidate {
  readonly longEdge: number;
  readonly mimeType: string;
  /** Where its bytes are on this phone, or null when they are not here. */
  readonly uri: string | null;
}

/** The file to send for a photo, from its stand-ins, or null when none is here. */
export function chooseStillSource(candidates: readonly StillCandidate[]): SendSource | null {
  const here = candidates.filter(
    (c): c is StillCandidate & { uri: string } => c.uri !== null && c.longEdge > 0,
  );
  const exact = here.find((c) => c.longEdge === SEND_LONG_EDGE);
  const below = here
    .filter((c) => c.longEdge < SEND_LONG_EDGE)
    .sort((a, b) => b.longEdge - a.longEdge)[0];
  const above = here
    .filter((c) => c.longEdge > SEND_LONG_EDGE)
    .sort((a, b) => a.longEdge - b.longEdge)[0];
  const chosen = exact ?? below ?? above;
  return chosen ? { uri: chosen.uri, mimeType: chosen.mimeType } : null;
}

/** The file to send for a video, or null when the video has nothing to send. */
export function chooseVideoSource(original: {
  readonly uri: string | null;
  readonly sizeBytes: number;
  readonly mimeType: string;
}): SendSource | null {
  if (original.uri === null) return null;
  if (!(original.sizeBytes > 0) || original.sizeBytes > MAX_SENT_VIDEO_BYTES) return null;
  return { uri: original.uri, mimeType: original.mimeType };
}

/**
 * Each record's file to send, for a page of records. A record with nothing to
 * send is absent from the map. One stand-in query for the whole page, because
 * the share sheet asks for the open photo and up to a hundred neighbors at once.
 */
export async function loadSendSources(
  deps: {
    readonly database: DatabaseAdapter;
    /** Where a key's bytes are on this phone, or null when they are not here. */
    readonly localFileUriFor: (key: string) => string | null;
  },
  records: readonly DataRecord[],
): Promise<Map<StarkeepId, SendSource>> {
  const out = new Map<StarkeepId, SendSource>();
  const stills = records.filter((r) => typeCategory(r.type) === "image");
  const standIns = stills.length > 0 ? await loadStandInsForPage(deps.database, stills) : new Map();
  for (const record of records) {
    const category = typeCategory(record.type);
    let source: SendSource | null = null;
    if (category === "image") {
      const candidates: StillCandidate[] = [];
      for (const s of (standIns.get(record.id) ?? []) as DataRecord[]) {
        // A still stand-in's fidelity is its long edge.
        if (typeof s.fidelity !== "number" || !s.objectStorageKey) continue;
        candidates.push({
          longEdge: s.fidelity,
          mimeType: s.type,
          uri: deps.localFileUriFor(s.objectStorageKey),
        });
      }
      source = chooseStillSource(candidates);
    } else if (category === "video") {
      source = chooseVideoSource({
        uri: record.objectStorageKey ? deps.localFileUriFor(record.objectStorageKey) : null,
        sizeBytes: record.sizeBytes,
        mimeType: record.type,
      });
    }
    if (source) out.set(record.id, source);
  }
  return out;
}
