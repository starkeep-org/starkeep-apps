/**
 * One timeline from the own library and the libraries of other members.
 *
 * Each library loads page by page, and each page is a beginning of its library
 * in the order of `compareCaptureOrder`. A photo shows only once every library
 * that has more pages has loaded past its place, because an earlier photo could
 * otherwise still arrive above it. The next page therefore comes from the
 * library whose loaded part ends first.
 *
 * The own library leads. Another library holds the timeline neither before its
 * first page nor while it is late. When such a library catches up, the photos
 * that the member already sees stay, although the timeline has not loaded that
 * far with the new library.
 */

import { compareCaptureOrder, type AppImage } from "@/photos-lib/client";
import { withinPages } from "./shown-photos";

export interface TimelineLibrary {
  /** Every photo that the page knows of the library, in the library's order. */
  readonly known: AppImage[];
  /** The last photo of the last page. */
  readonly pageEnd: AppImage | null;
  readonly hasMore: boolean;
  /** Whether the first page is here. */
  readonly loaded: boolean;
  /** Whether the timeline goes on without the rest of the library. Never so for the own one. */
  readonly late: boolean;
  /** The photos without a file that this page can show. */
  readonly withoutFile: ReadonlySet<string>;
}

export interface MergedTimeline {
  /** The photos to show, newest first. */
  readonly photos: AppImage[];
  /** The photos among them that wait for their files. */
  readonly hidden: ReadonlySet<string>;
  /** The place of each photo in the order. The same file has one place, and can have two dates of arrival. */
  readonly places: ReadonlyMap<string, AppImage>;
  /** The library that the next page comes from: 0 for the own one, then the others in turn. Null when nothing is left. */
  readonly next: number | null;
  /** Whether photos show from beyond the place that every library has reached. */
  readonly behind: boolean;
}

interface Item {
  /** The copy that shows. */
  image: AppImage;
  /** The copy that comes first in the order. */
  place: AppImage;
  waits: boolean;
  /** Whether a loaded page holds one of the copies. */
  paged: boolean;
}

const EMPTY: MergedTimeline = { photos: [], hidden: new Set(), places: new Map(), next: null, behind: false };

const fileOf = (image: AppImage) => image.contentHash ?? image.id;

const loadedPart = ({ known, pageEnd, hasMore }: TimelineLibrary) => withinPages(known, pageEnd, hasMore);

/** `seen` is the furthest photo that the member has on the screen. */
export function mergeTimeline(
  own: TimelineLibrary,
  others: readonly TimelineLibrary[],
  seen: AppImage | null,
): MergedTimeline {
  if (!own.loaded) return EMPTY;
  const libraries = [own, ...others];

  let next: number | null = null;
  libraries.forEach((library, i) => {
    if (!library.loaded || !library.hasMore || library.late) return;
    const first = next === null ? undefined : libraries[next]!.pageEnd;
    // A page without a photo leaves its library at the start.
    if (first === undefined) next = i;
    else if (first !== null && (library.pageEnd === null || compareCaptureOrder(library.pageEnd, first) < 0)) next = i;
  });
  const end = next === null ? null : libraries[next]!.pageEnd;
  const behind = next !== null && seen !== null && (end === null || compareCaptureOrder(seen, end) > 0);
  const limit = behind ? seen : end;

  const items: Item[] = [];
  const byFile = new Map<string, Item>();
  const add = (library: TimelineLibrary, image: AppImage, paged: boolean) => {
    const waits = library.withoutFile.has(image.id);
    const same = library === own ? undefined : byFile.get(fileOf(image));
    if (!same) {
      const item = { image, place: image, waits, paged };
      items.push(item);
      byFile.set(fileOf(image), item);
      return;
    }
    // The own copy comes first here, so it shows, unless it has no file yet.
    if (same.waits && !waits) {
      same.image = image;
      same.waits = false;
    }
    if (compareCaptureOrder(image, same.place) < 0) same.place = image;
    same.paged = true;
  };
  // An own photo from beyond the pages takes the place of another member's copy too.
  const ownPart = new Set(loadedPart(own));
  for (const image of own.known) add(own, image, ownPart.has(image));
  for (const library of others) {
    if (library.loaded) for (const image of loadedPart(library)) add(library, image, true);
  }

  const shown = items
    .filter(({ paged, place }) => paged && (next === null || (limit !== null && compareCaptureOrder(place, limit) <= 0)))
    .sort((a, b) => compareCaptureOrder(a.place, b.place));
  return {
    photos: shown.map((item) => item.image),
    hidden: new Set(shown.filter((item) => item.waits).map((item) => item.image.id)),
    places: new Map(shown.map((item) => [item.image.id, item.place])),
    next,
    behind,
  };
}
