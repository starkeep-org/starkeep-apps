/**
 * Whether a surface has a file it can show for a record.
 *
 * A device sends a photo's record ahead of its files, so a library lists
 * photos whose files are still on another device. A blurred preview is a
 * placeholder for a file that is loading. A record with no file this surface
 * can load gets no placeholder, so the grid leaves it out until a file
 * arrives (PHOTOS-SHARE-065, PHOTOS-MOBSYNC-026). The renditions batch, which
 * the grid's tiles ask, answers this per record.
 *
 * The facts come from the data server that answered:
 *
 * - In the cloud, a read with `include=stand-in-urls` checks which files have
 *   reached storage. It marks the original `awaiting-upload` and each missing
 *   size `awaiting_upload`.
 * - On a computer, the original reads `absent` when its bytes are not on the
 *   disk, and a size reads `placement: "here"` only when its bytes are.
 *
 * A server that reports neither fact leaves every record loadable, which is
 * how the grid behaved before this check.
 */

import { cloudCanDecode } from "./image-processing/derive-ladder";
import type { WireStandInSummary } from "./stand-in-candidates";

export interface LoadabilityFacts {
  readonly id: string;
  readonly type?: string;
  readonly mime_type?: string | null;
  readonly availability?: { readonly state: string };
  readonly stand_ins?: WireStandInSummary;
}

export function hasLoadableFile(record: LoadabilityFacts, cloud: boolean): boolean {
  const sizes = (record.stand_ins?.sizes ?? []).filter(
    (size) => size.role !== "original" && size.record_id && size.placement !== "missing",
  );
  const sizePresent = (size: (typeof sizes)[number]) =>
    cloud ? !size.awaiting_upload : size.placement === "here";
  if (sizes.some(sizePresent)) return true;

  const state = record.availability?.state;
  const originalPresent = cloud
    ? state !== "awaiting-upload" && state !== "absent"
    : state !== "absent";
  if (!originalPresent) return false;

  // The cloud cannot read a HEIC original. While the device that wrote it is
  // still uploading its previews, the original is no file to show
  // (PHOTOS-SHARE-066). With no preview on its way, the photo shows
  // "Cannot be displayed" instead (PHOTOS-IMPORT-036).
  const type = record.mime_type ?? record.type ?? "";
  if (cloud && type.startsWith("image/") && !cloudCanDecode(type)) {
    return !sizes.some((size) => size.awaiting_upload);
  }
  return true;
}
