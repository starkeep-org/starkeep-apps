/**
 * The own timeline with the libraries of other members in it.
 *
 * `OtherLibrary` loads each of them in a tree of its own and reports what it
 * has. This hook puts the reports and the own library together by the rules of
 * `merged-timeline.ts`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { compareCaptureOrder, type AppImage } from "@/photos-lib/client";
import { lastOnScreen } from "@/photos-ui/components/grid/keep-place";
import type { LibraryCaches } from "@/photos-ui/context/library-scope";
import type { ReceivedView } from "./library-views";
import { mergeTimeline, type TimelineLibrary } from "./merged-timeline";
import { LEAVES_AFTER_MS } from "./request-line";
import { withinPages } from "./shown-photos";

/** What one other library has, as its tree reports it. */
export interface OtherLibraryReport extends TimelineLibrary, LibraryCaches {
  readonly viewId: string;
  /** Why the library no longer opens, or null. */
  readonly refusal: string | null;
  /** Whether to say that the photos could not load. */
  readonly failing: boolean;
  readonly nextCursor: string | null;
  readonly loadingMore: boolean;
  readonly loadMore: () => void;
  readonly check: () => Promise<void>;
}

/** The own library, with its ways to load. */
export interface OwnLibrary {
  readonly known: AppImage[];
  readonly pageEnd: AppImage | null;
  readonly nextCursor: string | null;
  readonly loaded: boolean;
  readonly withoutFile: ReadonlySet<string>;
  readonly loadingMore: boolean;
  readonly loadMore: () => void;
}

export function useTimeline(own: OwnLibrary, views: readonly ReceivedView[], openPhotoId: string | null) {
  const [reports, setReports] = useState<ReadonlyMap<string, OtherLibraryReport>>(new Map());
  /** The furthest photo that the member had on the screen at the last report. */
  const [seen, setSeen] = useState<AppImage | null>(null);
  const places = useRef<ReadonlyMap<string, AppImage>>(new Map());
  const openPhoto = useRef(openPhotoId);
  openPhoto.current = openPhotoId;

  /** Null when the library leaves the page. */
  const report = useCallback((viewId: string, library: OtherLibraryReport | null) => {
    // Read before the report changes the page.
    const place = (id: string | null) => (id === null ? null : (places.current.get(id) ?? null));
    const [grid, viewer] = [place(lastOnScreen()), place(openPhoto.current)];
    setSeen(grid && viewer ? (compareCaptureOrder(grid, viewer) > 0 ? grid : viewer) : (grid ?? viewer));
    setReports((now) => {
      const next = new Map(now);
      if (library) next.set(viewId, library);
      else next.delete(viewId);
      return next;
    });
  }, []);

  const others = useMemo(
    () =>
      views.flatMap(({ id }) => {
        const library = reports.get(id);
        return library && library.refusal === null ? [library] : [];
      }),
    [views, reports],
  );
  const { known, pageEnd, loaded, withoutFile } = own;
  const hasMore = own.nextCursor !== null;
  const merged = useMemo(() => {
    if (others.length === 0) {
      const photos = withinPages(known, pageEnd, hasMore);
      return { photos, hidden: withoutFile, places: new Map(photos.map((p) => [p.id, p])), next: hasMore ? 0 : null, behind: false };
    }
    return mergeTimeline({ known, pageEnd, hasMore, loaded, withoutFile, late: false }, others, seen);
  }, [known, pageEnd, hasMore, loaded, withoutFile, others, seen]);
  places.current = merged.places;

  const nextLibrary = merged.next === null ? null : merged.next === 0 ? own : others[merged.next - 1]!;
  const loadNext = nextLibrary?.loadMore;
  const loadMore = useCallback(() => loadNext?.(), [loadNext]);
  const loadingMore = nextLibrary?.loadingMore ?? false;
  const nextPage = nextLibrary ? `${merged.next}:${nextLibrary.nextCursor}` : null;
  // Photos below the place that a library has reached show without its own ones
  // among them, so the page goes on with that library at once.
  useEffect(() => {
    if (merged.behind && !loadingMore) loadMore();
  }, [merged.behind, loadingMore, loadMore, nextPage]);

  const caches = useMemo(() => new Map(others.map((library) => [library.viewId, library])), [others]);
  const current = useRef(others);
  current.current = others;
  /** One library after the other. One without an answer keeps nobody waiting for good. */
  const checkOthers = useCallback(async () => {
    for (const { check } of current.current) {
      await Promise.race([check(), new Promise((resolve) => setTimeout(resolve, LEAVES_AFTER_MS))]);
    }
  }, []);

  return {
    photos: merged.photos,
    hidden: merged.hidden,
    hasMore: merged.next !== null,
    /** Changes with each page, and is null once nothing is left to load. */
    nextPage,
    loadMore,
    loadingMore,
    others,
    caches,
    report,
    checkOthers,
    /** Whether the library of a view has gone. */
    ended: (viewId: string) => (reports.get(viewId)?.refusal ?? null) !== null,
    failing: (viewId: string) => reports.get(viewId)?.failing ?? false,
    /** Whether every other library has its first page, or cannot get it now. */
    settled: views.every(({ id }) => {
      const library = reports.get(id);
      return library !== undefined && (library.loaded || library.refusal !== null || library.failing);
    }),
  };
}
