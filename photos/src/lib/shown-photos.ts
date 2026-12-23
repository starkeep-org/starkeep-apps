/**
 * Which photos the grid shows and the viewer steps to.
 *
 * A photo whose renditions answer found no file this surface can show stays
 * out of the grid and out of the viewer's next and previous, until a later
 * answer finds a file (PHOTOS-SHARE-065, PHOTOS-SHARE-068). The answers come
 * from the tiles' own requests, so a photo no tile has asked about yet counts
 * as shown.
 */

import { compareCaptureOrder, type AppImage } from "@/photos-lib/client";

/**
 * The part of the library that the loaded pages cover. `photos` holds every
 * photo the page knows, in the library's order, and some came another way than
 * by a page. One of them that sorts after the last page waits: the photos
 * between it and that page have not loaded, and beside the wrong neighbours it
 * would look like the end of the library.
 */
export function withinPages(photos: AppImage[], pageEnd: AppImage | null, hasMore: boolean): AppImage[] {
  if (!hasMore) return photos;
  return pageEnd === null ? [] : photos.filter((p) => compareCaptureOrder(p, pageEnd) <= 0);
}

/** `photos` without the ones in `hidden`, or `photos` itself when none is. */
export function withoutRecords<T extends { readonly id: string }>(
  photos: T[],
  hidden: ReadonlySet<string>,
): T[] {
  if (hidden.size === 0 || !photos.some((p) => hidden.has(p.id))) return photos;
  return photos.filter((p) => !hidden.has(p.id));
}

/** The nearest photos before and after `index` that are not in `hidden`. */
export function stepNeighbours<T extends { readonly id: string }>(
  photos: readonly T[],
  index: number,
  hidden: ReadonlySet<string>,
): { previous: T | null; next: T | null } {
  if (index < 0 || index >= photos.length) return { previous: null, next: null };
  let previous: T | null = null;
  for (let i = index - 1; i >= 0 && !previous; i--) if (!hidden.has(photos[i]!.id)) previous = photos[i]!;
  let next: T | null = null;
  for (let i = index + 1; i < photos.length && !next; i++) if (!hidden.has(photos[i]!.id)) next = photos[i]!;
  return { previous, next };
}
