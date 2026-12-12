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

export interface LibraryRead {
  readonly items: readonly LibraryItem[];
  /** Where the next page starts, or null at the end of the library. */
  readonly nextCursor: string | null;
  /** Whether the read passed photos that wait for a file. */
  readonly waiting: boolean;
}

export interface PageOptions {
  readonly limit: number;
  readonly grid: GridGeometry;
}

/** Read on from `cursor` until there are `wanted` tiles, `maxPages` were read, or the library ends. */
export async function readPages(
  deps: LibraryDeps,
  options: PageOptions & { readonly cursor: string | null; readonly wanted: number; readonly maxPages: number },
): Promise<LibraryRead> {
  const items: LibraryItem[] = [];
  let cursor = options.cursor;
  let waiting = false;
  for (let page = 0; page < options.maxPages; page += 1) {
    const read = await listLibrary(deps, {
      limit: options.limit,
      grid: options.grid,
      ...(cursor ? { cursor } : {}),
    });
    items.push(...read.items);
    waiting ||= read.waiting > 0;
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
    readonly previous: Pick<LibraryRead, "nextCursor"> & { readonly items: readonly LibraryItem[] };
  },
): Promise<LibraryRead> {
  const { previous, wanted } = options;
  const top = await readPages(deps, { ...options, cursor: null });
  const missing = wanted - top.items.length;
  if (top.nextCursor === null || missing <= 0) return top;

  const found = new Set(top.items.map((item) => item.record.id));
  const ids = previous.items.map((item) => item.record.id).filter((id) => !found.has(id));
  if (ids.length === 0) return top;
  const kept = await deps.database.query({
    ...ORIGINALS_ONLY,
    sort: LIBRARY_ORDER,
    limit: missing,
    filters: [...ORIGINALS_ONLY.filters, { field: "id", operator: "in", value: ids }],
  });
  return {
    items: [...top.items, ...(await resolveLibraryItems(deps, kept.records, options.grid))],
    // A cursor names a place in the order, whatever the query filtered on.
    nextCursor: kept.hasMore ? kept.nextCursor : previous.nextCursor,
    waiting: top.waiting,
  };
}
