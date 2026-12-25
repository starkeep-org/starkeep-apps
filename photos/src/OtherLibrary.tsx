/**
 * The library of another member, beside the own one on the same page.
 *
 * It loads in a tree of its own, as the separate place does (`ViewedLibrary`),
 * and reports its photos to the timeline (`use-timeline.ts`). Below the own
 * albums it shows the other member's, and the photos of an open one.
 */
import React, { useEffect, useMemo, useState } from "react";
import { PhotoUrlProvider, PhotoViewer } from "@/photos-ui";
import type { AppImage } from "@/photos-lib/client";
import type { ListLayoutPreferences } from "./lib/list-layout-preferences";
import type { ReceivedView } from "./lib/library-views";
import { LEAVES_AFTER_MS } from "./lib/request-line";
import { useViewedLibrary } from "./lib/use-viewed-library";
import { useViewerSteps } from "./lib/use-viewer-steps";
import type { OtherLibraryReport } from "./lib/use-timeline";
import { ViewedAlbums, ViewedLibraryTree } from "./ViewedLibrary";

/** How many failures in a row the page takes before it says so. */
const SAY_SO_AFTER = 3;

const NO_PHOTOS: AppImage[] = [];
const nothing = () => {};

interface Props {
  view: ReceivedView;
  report: (viewId: string, library: OtherLibraryReport | null) => void;
  /** The photo that the address names in this library, or null. */
  photoId: string | null;
  open: (photoId: string) => void;
  step: (photoId: string) => void;
  close: () => void;
  /** Null outside of the albums, and else the open album of this library, if one is open. */
  albums: { openId: string | null } | null;
  /** Open an album, or with null the list of all albums. */
  onAlbum: (albumId: string | null) => void;
  layout: ListLayoutPreferences;
  narrow: boolean;
}

export function OtherLibrary(props: Props) {
  return (
    <ViewedLibraryTree viewId={props.view.id}>
      <Library {...props} />
    </ViewedLibraryTree>
  );
}

function Library({ view, report, photoId, open, step, close, albums: shown, onAlbum, layout, narrow }: Props) {
  const viewId = view.id;
  const owner = useMemo(() => ({ viewId, email: view.ownerEmail }), [viewId, view.ownerEmail]);
  const viewed = useViewedLibrary({
    viewId,
    owner,
    openPhotoId: photoId,
    onMissing: close,
    albumsOpen: shown !== null,
    led: true,
  });
  const { state, known, hasMore, pages, albums, sizes, withoutFile, getFullSizeSrc, refusal, check } = viewed;
  const { loaded, pageEnd, nextCursor } = state;
  const { loadMore, loadingMore } = pages;

  const waiting = !loaded || loadingMore;
  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    setOverdue(false);
    if (!waiting) return;
    const timer = setTimeout(() => setOverdue(true), LEAVES_AFTER_MS);
    return () => clearTimeout(timer);
  }, [waiting, nextCursor]);
  const late = pages.error !== null || overdue;
  const failing = late || viewed.failures >= SAY_SO_AFTER;

  const now = useMemo(
    (): OtherLibraryReport => ({
      viewId, known, pageEnd, nextCursor, hasMore, loaded, late, failing, withoutFile, refusal, loadingMore, loadMore, check, sizes, getFullSizeSrc,
    }),
    [viewId, known, pageEnd, nextCursor, hasMore, loaded, late, failing, withoutFile, refusal, loadingMore, loadMore, check, sizes, getFullSizeSrc],
  );
  useEffect(() => report(viewId, now), [report, viewId, now]);
  useEffect(() => () => report(viewId, null), [report, viewId]);

  const openId = shown?.openId ?? null;
  const albumPhotos = openId === null ? [] : albums.membersOf(openId);
  const viewer = useViewerSteps({
    photoId: openId === null ? null : photoId,
    list: albumPhotos,
    library: NO_PHOTOS,
    known: albums.photos,
    hidden: withoutFile,
    nextCursor: null,
    cannotLoad: false,
    loadMore: nothing,
    step,
  });
  // An album that its owner deleted, or that went with the view, leaves for the list.
  const albumGone = openId !== null && (refusal !== null || (!albums.loading && !albums.albums.some((a) => a.id === openId)));
  useEffect(() => {
    if (albumGone) onAlbum(null);
  }, [albumGone, onAlbum]);

  if (shown === null || refusal !== null) return null;
  return (
    <PhotoUrlProvider getThumbnailSrc={getFullSizeSrc} getFullSizeSrc={getFullSizeSrc}>
      <section aria-label={`Albums of ${view.ownerEmail}`}>
        {openId === null ? (
          <h2 style={{ margin: 0, padding: "16px 16px 0", fontSize: 15, overflowWrap: "anywhere" }}>{view.ownerEmail}</h2>
        ) : null}
        <ViewedAlbums viewed={viewed} openId={openId} onOpen={onAlbum} onSelect={open} layout={layout} narrow={narrow} />
      </section>
      {viewer.image ? (
        <PhotoViewer image={viewer.image} onClose={close} onPrevious={viewer.onPrevious} onNext={viewer.onNext} />
      ) : null}
    </PhotoUrlProvider>
  );
}
