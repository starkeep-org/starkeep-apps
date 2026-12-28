/**
 * The photos and albums of another member, read through a view. Runs below the
 * providers of that library's own tree (`ViewedLibraryTree`).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { compareCaptureOrder, type AppImage } from "@/photos-lib/client";
import type { PhotoOwner } from "@/photos-lib/types/app-image";
import { usePhotoContext } from "@/photos-ui/context/photo-context";
import { useRecordsWithoutFile, useRenditionResolutionCache } from "@/photos-ui/context/rendition-resolution-context";
import { withinPages } from "./shown-photos";
import { useFullSizeUrlCache } from "./use-full-size-url-cache";
import { usePhotoFreshness } from "./usePhotoFreshness";
import { usePhotoPages } from "./use-photo-pages";
import { useViewedAlbums } from "./use-viewed-albums";

/** The pause before a first page that failed is asked for again. It doubles up to the longest. */
const RETRY_FIRST_MS = 500;
const RETRY_LONGEST_MS = 30_000;

export function useViewedLibrary({
  viewId,
  owner,
  openPhotoId,
  onMissing,
  albumsOpen,
  led = false,
}: {
  viewId: string;
  /** Marks each photo with its owner, for a place that shows several libraries. */
  owner?: PhotoOwner;
  openPhotoId: string | null;
  onMissing: () => void;
  albumsOpen: boolean;
  /** Whether the own library stands beside this one, and leads the checks for changes. */
  led?: boolean;
}) {
  const { state, dispatch } = usePhotoContext();
  const sizes = useRenditionResolutionCache();
  const withoutFile = useRecordsWithoutFile();
  const [error, setError] = useState<string | null>(null);
  /** How many loads and checks have failed since the last one that worked. */
  const [failures, setFailures] = useState(0);
  /** Why nothing shows: the view has ended, or the cloud refuses this account. */
  const [refusal, setRefusal] = useState<string | null>(null);

  const pages = usePhotoPages({
    // The albums' photos are not part of this list: `useViewedAlbums` holds them.
    albumsShown: false,
    openPhotoId,
    refused: refusal !== null,
    onRefusal: setRefusal,
    onMissing,
  });
  const albums = useViewedAlbums(viewId, albumsOpen, setRefusal);
  const { check } = usePhotoFreshness({
    onInitialLoad: (images, nextCursor) => dispatch({ type: "ADD_PAGE", images, nextCursor }),
    onMerge: (images) => pages.change({ type: "UPSERT_IMAGES", images }),
    onRemove: (ids) => {
      pages.change({ type: "REMOVE_IMAGES", ids });
      albums.forget(ids);
    },
    onReadAgain: pages.readAgain,
    onLoadingChange: (loading) => dispatch({ type: "SET_LOADING", loading }),
    onError: (message) => {
      setError(message);
      setFailures((n) => n + 1);
    },
    onRefusal: (sentence) => {
      setRefusal(sentence);
      if (sentence !== null) return;
      setError(null);
      setFailures(0);
    },
    onPolicies: (policies) => dispatch({ type: "SET_POLICIES", policies }),
    refreshActiveResolutions: () => sizes.refreshPending(),
    led,
  });

  // Beside the own library, a first page that failed does not wait for the next check.
  const { loaded } = state;
  useEffect(() => {
    if (!led || loaded || failures === 0 || refusal !== null) return;
    const pause = Math.min(RETRY_FIRST_MS * 2 ** (failures - 1), RETRY_LONGEST_MS);
    const timer = setTimeout(() => void check(), pause);
    return () => clearTimeout(timer);
  }, [led, loaded, failures, refusal, check]);

  const { viewId: ownerView, email } = owner ?? {};
  const mark = useCallback(
    (image: AppImage): AppImage =>
      ownerView === undefined || email === undefined ? image : { ...image, owner: { viewId: ownerView, email } },
    [ownerView, email],
  );
  const known = useMemo(
    () => state.images.filter((img) => img.parentId === null).map(mark).sort(compareCaptureOrder),
    [state.images, mark],
  );
  const albumPhotos = useMemo(() => albums.photos.map(mark), [albums.photos, mark]);
  const hasMore = state.nextCursor !== null;
  const library = useMemo(() => withinPages(known, state.pageEnd, hasMore), [known, state.pageEnd, hasMore]);
  const membersOf = useCallback(
    (albumId: string) => albumPhotos.filter((img) => img.albumIds?.includes(albumId)),
    [albumPhotos],
  );

  useEffect(() => {
    sizes.retainRecords(new Set([...known, ...albumPhotos].map((img) => img.id)));
  }, [known, albumPhotos, sizes]);

  return {
    state,
    /** Every photo that the page knows, in the library's order. */
    known,
    /** The library as far as its pages have loaded. */
    library,
    hasMore,
    pages,
    albums: { ...albums, photos: albumPhotos, membersOf },
    sizes,
    withoutFile,
    getFullSizeSrc: useFullSizeUrlCache(),
    error,
    failures,
    refusal,
    check,
  };
}

export type ViewedLibraryState = ReturnType<typeof useViewedLibrary>;
