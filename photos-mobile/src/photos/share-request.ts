/**
 * What "Share" in the viewer asks Android's share sheet for.
 *
 * Pure: the files come from `send-source.ts`, and the native module
 * (`modules/starkeep-share`) only carries out the answer.
 *
 * ## The strip
 *
 * Android 15 shows a strip of items beside the one being shared, each with a
 * checkbox. The strip holds the open photo's neighbors in library order, up to
 * {@link STRIP_NEIGHBORS} on each side, as Google Photos does. A neighbor with
 * nothing to send is left out, because ticking it could send nothing.
 *
 * ## A video with nothing to send
 *
 * A video too large to send, or one whose original is not on the phone, gets
 * its link instead (decision B of the STA-92 plan). "Share" then opens the
 * link screen rather than the share sheet.
 */

import { typeCategory, type DataRecord, type StarkeepId } from "@starkeep/protocol-primitives";
import type { SendSource } from "./send-source";

/** How many neighbors the strip offers on each side of the open photo. */
export const STRIP_NEIGHBORS = 50;

/** The type of a video's poster, which the strip shows for the video. */
const VIDEO_PREVIEW_TYPE = "image/jpeg";

export interface ShareSheetItem {
  readonly recordId: string;
  readonly uri: string;
  readonly mimeType: string;
  readonly displayName: string;
  readonly sizeBytes: number | null;
  readonly previewUri: string | null;
  readonly previewMimeType: string | null;
}

export interface ShareSheetAction {
  readonly id: ShareActionId;
  readonly label: string;
  readonly icon: "link" | "album";
}

export type ShareActionId = "create-link" | "add-to-album";

export type ShareRequest =
  | {
      readonly kind: "sheet";
      readonly items: readonly ShareSheetItem[];
      /** Index into {@link items} of the open photo. */
      readonly focused: number;
      readonly actions: readonly ShareSheetAction[];
    }
  /** A video with nothing to send: open its link screen instead. */
  | { readonly kind: "link"; readonly recordId: StarkeepId }
  /** A photo with no preview on the phone yet. */
  | { readonly kind: "nothing" };

/** One library item, as the request needs it. */
export interface ShareCandidate {
  readonly record: DataRecord;
  /**
   * The picture the item shows, which for a video is its poster once one
   * exists. The viewer paints a video without a poster from the video itself.
   */
  readonly paintedUri: string | null;
  /** The record's own bytes on this phone, which for a video is the playable file. */
  readonly ownUri?: string | null;
}

/**
 * The still that stands for a video in the strip: its poster, never the video
 * itself. Null leaves the share module to ask Android's media store for a
 * frame.
 */
export function videoPreviewOf(candidate: ShareCandidate, sentUri: string): string | null {
  const painted = candidate.paintedUri;
  if (!painted || painted === sentUri || painted === candidate.ownUri) return null;
  return painted;
}

/** The neighbors of `page[at]` the strip may offer, nearest included, in page order. */
export function stripWindow<T>(page: readonly T[], at: number): { readonly items: readonly T[]; readonly at: number } {
  const start = Math.max(0, at - STRIP_NEIGHBORS);
  const end = Math.min(page.length, at + STRIP_NEIGHBORS + 1);
  return { items: page.slice(start, end), at: at - start };
}

/** The buttons the share sheet's row shows. */
export function shareActions(options: { readonly links: boolean; readonly albums: boolean }): ShareSheetAction[] {
  const actions: ShareSheetAction[] = [];
  if (options.links) actions.push({ id: "create-link", label: "Create link", icon: "link" });
  if (options.albums) actions.push({ id: "add-to-album", label: "Add to album", icon: "album" });
  return actions;
}

/**
 * The request for sharing `window[at]`.
 *
 * `sources` holds each record's file to send; a record absent from it has
 * nothing to send.
 */
export function buildShareRequest(
  window: readonly ShareCandidate[],
  at: number,
  sources: ReadonlyMap<string, SendSource>,
  actions: readonly ShareSheetAction[],
): ShareRequest {
  const opened = window[at];
  if (!opened) return { kind: "nothing" };
  if (!sources.has(opened.record.id)) {
    return typeCategory(opened.record.type) === "video"
      ? { kind: "link", recordId: opened.record.id }
      : { kind: "nothing" };
  }
  const items: ShareSheetItem[] = [];
  let focused = 0;
  window.forEach((candidate, index) => {
    const source = sources.get(candidate.record.id);
    if (!source) return;
    if (index === at) focused = items.length;
    const video = typeCategory(candidate.record.type) === "video";
    const preview = video ? videoPreviewOf(candidate, source.uri) : null;
    items.push({
      recordId: candidate.record.id,
      uri: source.uri,
      mimeType: source.mimeType,
      displayName: displayNameFor(candidate.record, source.mimeType),
      sizeBytes: video && candidate.record.sizeBytes > 0 ? candidate.record.sizeBytes : null,
      previewUri: preview,
      previewMimeType: preview ? VIDEO_PREVIEW_TYPE : null,
    });
  });
  return { kind: "sheet", items, focused, actions };
}

const EXTENSIONS: Record<string, string> = {
  "image/avif": "avif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

/**
 * The name a receiving app shows: the original's name, with the extension of
 * the file actually sent. "IMG_0042.jpg" sent as its AVIF preview is
 * "IMG_0042.avif", so an app that trusts the extension opens it as what it is.
 */
export function displayNameFor(record: DataRecord, mimeType: string): string {
  const original = record.originalFilename?.trim() || `photo-${record.id.slice(-8)}`;
  const extension = EXTENSIONS[mimeType];
  if (!extension) return original;
  const dot = original.lastIndexOf(".");
  const base = dot > 0 ? original.slice(0, dot) : original;
  return `${base}.${extension}`;
}
