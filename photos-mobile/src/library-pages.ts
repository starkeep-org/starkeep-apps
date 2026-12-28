/**
 * Reading the library page by page while some of its photos wait.
 *
 * A photo that another device added can reach this phone before any file of it
 * does, and the grid leaves it out until then (PHOTOS-MOBSYNC-041). A page can
 * therefore hold fewer tiles than records, or none. These reads count the
 * tiles they found and never take a short page for a short library.
 */

import { LIBRARY_ORDER, listLibrary, ORIGINALS_ONLY, resolveLibraryItems } from "./library";
import type { LibraryDeps, LibraryItem } from "./library";
import type { GridGeometry } from "./photos/render-target";
import type { WaitingPhoto } from "./waiting-photos";

export interface LibraryRead {
  readonly items: readonly LibraryItem[];
  /** Where the next page starts, or null at the end of the library. */
  readonly nextCursor: string | null;
  /** The photos the read passed that wait for a file, in the library's order. */
  readonly waiting: readonly WaitingPhoto[];
}

export interface PageOptions {
  readonly limit: number;
  readonly grid: GridGeometry;
}

/** The photos that wait in a page read on from `items`: those at its top come after the last of them. */
export function continuing(items: readonly LibraryItem[], waiting: readonly WaitingPhoto[]): WaitingPhoto[] {
  const last = items.at(-1)?.record.id ?? null;
  return waiting.map((photo) => ({ ...photo, after: photo.after ?? last }));
}

/** Read on from `cursor` until there are `wanted` tiles, `maxPages` were read, or the library ends. */
export async function readPages(
  deps: LibraryDeps,
  options: PageOptions & { readonly cursor: string | null; readonly wanted: number; readonly maxPages: number },
): Promise<LibraryRead> {
  const items: LibraryItem[] = [];
  const waiting: WaitingPhoto[] = [];
  let cursor = options.cursor;
  for (let page = 0; page < options.maxPages; page += 1) {
    const read = await listLibrary(deps, {
      limit: options.limit,
      grid: options.grid,
      ...(cursor ? { cursor } : {}),
    });
    waiting.push(...continuing(items, read.waiting));
    items.push(...read.items);
    cursor = read.hasMore ? read.nextCursor : null;
    if (cursor === null || items.length >= options.wanted) break;
  }
  return { items, nextCursor: cursor, waiting };
}

/**
 * Read the library again from the top, for a grid that shows `previous`.
 *
 * Many photos can wait at the top at once, after an import on a computer, and
 * reading past all of them on every sync would cost a large library thousands
 * of rows each time. So the read stops after `maxPages`, and the tiles still
 * missing come from the grid itself, by their ids. They stay below the photos
 * just read, because the read starts at the newest.
 */
export async function rereadLibrary(
  deps: LibraryDeps,
  options: PageOptions & {
    readonly wanted: number;
    readonly maxPages: number;
    readonly previous: LibraryRead;
  },
): Promise<LibraryRead> {
  const { previous, wanted } = options;
  const top = await readPages(deps, { ...options, cursor: null });
  const missing = wanted - top.items.length;
  if (top.nextCursor === null || missing <= 0) return top;

  const found = new Set([...top.items, ...top.waiting].map(({ record }) => record.id));
  const ids = previous.items.map((item) => item.record.id).filter((id) => !found.has(id));
  if (ids.length === 0) return top;
  const kept = await deps.database.query({
    ...ORIGINALS_ONLY,
    sort: LIBRARY_ORDER,
    limit: missing,
    filters: [...ORIGINALS_ONLY.filters, { field: "id", operator: "in", value: ids }],
  });
  const items = [...top.items, ...(await resolveLibraryItems(deps, kept.records, options.grid))];
  // The next page reads the photos after the last tile again.
  const placed = new Set((kept.hasMore ? items.slice(0, -1) : items).map((item) => item.record.id));
  return {
    items,
    // A cursor names a place in the order, whatever the query filtered on.
    nextCursor: kept.hasMore ? kept.nextCursor : previous.nextCursor,
    // The read did not reach the photos that wait further down.
    waiting: [
      ...top.waiting,
      ...previous.waiting.filter(
        ({ record, after }) => !found.has(record.id) && after !== null && placed.has(after),
      ),
    ],
  };
}
