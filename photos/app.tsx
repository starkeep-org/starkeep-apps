import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  PhotoProvider,
  PhotoUrlProvider,
  PhotoGrid,
  PhotoViewer,
  usePhotoContext,
  VisionPanel,
  PeopleView,
  RenditionResolutionProvider,
  useRenditionResolutionCache,
  useRecordsWithoutFile,
  SelectionProvider,
  SelectionLayer,
  AlbumsView,
  AlbumHeader,
  PublicLinkDialog,
  useDeleteAlbum,
  linkDialogKey,
  type LinkSubject,
} from "@/photos-ui";
import {
  addPhotoFromPath,
  deletePhoto,
  getPhotoFileUrls,
} from "./src/lib/data-server-client";
import {
  createUrlBatchLoader,
  type UrlBatchLoader,
} from "./src/lib/url-batch-loader";
import { AppNotAllowedError } from "./src/lib/app-refusal";
import { FORCE_REMOTE } from "./src/lib/data-source-context";
import { AuthGate } from "./src/lib/AuthGate";
import { CoverImageBanner, CoverImageProvider } from "./src/lib/CoverImage";
import { LOCAL_ADMIN_STORAGE_URL, SettingsMenu } from "./src/lib/SettingsMenu";
import { signOut } from "./src/lib/sign-out";
import { photoRecordToAppImage } from "./src/lib/photoRecordToAppImage";
import { usePhotoFreshness } from "./src/lib/usePhotoFreshness";
import { usePhotoRoute } from "./src/lib/photo-route";
import { usePhotoPages } from "./src/lib/use-photo-pages";
import { stepNeighbours, withinPages, withoutRecords } from "./src/lib/shown-photos";
import { useListLayoutPreferences } from "./src/lib/list-layout-preferences";
import {
  useNarrowViewport,
  usePrefersReducedMotion,
} from "./src/lib/use-narrow-viewport";
import { useHideOnScrollDown } from "./src/lib/use-hide-on-scroll-down";
import { compareCaptureOrder, type Album } from "@/photos-lib/client";
import { useAlbums } from "./src/lib/use-albums";

function useFullSizeUrlCache() {
  const [urlMap, setUrlMap] = useState<ReadonlyMap<string, string>>(new Map());

  // Coalesce per-photo URL lookups into one batch call per flush window —
  // with lazy thumbnails, a scroll burst becomes a single request instead of
  // a request per visible photo. Created lazily (not at mount) and nulled on
  // unmount so StrictMode's dev mount→unmount→mount cycle can't leave a
  // disposed loader behind.
  const loaderRef = useRef<UrlBatchLoader | null>(null);
  useEffect(
    () => () => {
      loaderRef.current?.dispose();
      loaderRef.current = null;
    },
    [],
  );

  return useCallback(
    (imageId: string): string | null => {
      const cached = urlMap.get(imageId);
      if (cached) return cached;
      loaderRef.current ??= createUrlBatchLoader({
        loadBatch: getPhotoFileUrls,
        onLoaded: (urls) =>
          setUrlMap((prev) => {
            const next = new Map(prev);
            for (const [id, url] of urls) next.set(id, url);
            return next;
          }),
      });
      loaderRef.current.request(imageId);
      return null;
    },
    [urlMap],
  );
}

/**
 * Which screen the shell shows. The library and the albums are tabs; an album
 * is the library grid narrowed to its members. Kept in state rather than the
 * URL: the open photo is the one thing a link names.
 */
type View =
  { kind: "library" } | { kind: "albums" } | { kind: "album"; id: string };

const IMAGE_EXTENSIONS: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  avif: "image/avif",
  tiff: "image/tiff",
};

/** How close to the last loaded photo the viewer comes before the next page loads. */
const VIEWER_LOADS_AHEAD = 10;

export function PhotosAppInner() {
  const { state, dispatch } = usePhotoContext();
  const resolutionCache = useRenditionResolutionCache();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The cloud's sentence while it refuses this account, in place of every photo and album. */
  const [refusal, setRefusal] = useState<string | null>(null);
  // Mounted unconditionally: both panels return null when the vision routes
  // answer 501, so the local/remote decision stays server-side rather than
  // being re-derived from the build flag here.
  const [showVision, setShowVision] = useState(false);
  const [showPeople, setShowPeople] = useState(false);
  const [layout, setLayout] = useListLayoutPreferences();
  const narrow = useNarrowViewport();
  // Only on a phone, where the header is a real fraction of the screen. On a
  // desktop there is room for it and a header that moves on its own is a
  // distraction rather than a saving.
  const headerHidden = useHideOnScrollDown(narrow);
  const reducedMotion = usePrefersReducedMotion();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { photoId, open, step, close } = usePhotoRoute();

  // Build the display list. Renditions never appear here in their own right:
  // the library query excludes them server-side by label, so every record in
  // `state.images` is an original and each carries its resolved renditions in
  // `variants`. An original with no variants has nothing derived yet and is
  // shown as a placeholder box.
  //
  // The `parentId` split this used to do could not work for exactly that
  // reason — the set of records with a parent is always empty here, so every
  // original counted as an orphan and every page load re-derived the whole
  // library.
  const originals = state.images.filter((img) => img.parentId === null);

  // Sorted client-side by the key the *server* cut the page on, rather than by
  // one of this component's choosing. `/api/photos/library` asks for
  // `order=captured_at.desc,created_at.desc`, so a page is a prefix of the
  // library in that order; sorting here by anything else would show a page
  // ordered one way and continued another once the library outgrows one page.
  //
  // The sort still has to happen, for two reasons the server cannot cover:
  // `state.images` keeps no order, and `dateTakenOverride` lives in Photos' own
  // syncable table where the records query cannot reach it. See
  // `photos-lib/capture-order.ts`.
  //
  // `knownImages` holds photos from beyond the loaded pages too. An album, the
  // viewer and the public-link dialog look a photo up there. The library grid
  // shows `libraryImages`, which ends where the pages do.
  const knownImages = React.useMemo(
    () =>
      state.images
        .filter((img) => img.parentId === null)
        .sort(compareCaptureOrder),
    [state.images],
  );
  const hasMore = state.nextCursor !== null;
  const libraryImages = React.useMemo(
    () => withinPages(knownImages, state.pageEnd, hasMore),
    [knownImages, state.pageEnd, hasMore],
  );

  // A photo whose tile found no file to show stays out of the grid, the
  // albums and the viewer's steps until a file arrives (PHOTOS-SHARE-065).
  const withoutFile = useRecordsWithoutFile();
  const shownLibrary = React.useMemo(
    () => withoutRecords(libraryImages, withoutFile),
    [libraryImages, withoutFile],
  );
  const shownKnown = React.useMemo(
    () => withoutRecords(knownImages, withoutFile),
    [knownImages, withoutFile],
  );

  const [view, setView] = useState<View>({ kind: "library" });
  const pages = usePhotoPages({
    albumsShown: view.kind !== "library",
    openPhotoId: photoId,
    refused: refusal !== null,
    onRefusal: setRefusal,
    onMissing: close,
  });
  const albums = useAlbums(
    (ids, albumId, member) =>
      pages.change({ type: "SET_ALBUM_MEMBERSHIP", ids, albumId, member }),
    (albumId) => pages.change({ type: "FORGET_ALBUM", albumId }),
    refusal !== null,
  );
  const [linkDialogFor, setLinkDialogFor] = useState<LinkSubject | null>(null);
  const albumDeletion = useDeleteAlbum(albums.remove);
  const photoSubject = useCallback(
    (photoId: string): LinkSubject => ({
      kind: "photo",
      photoId,
      name:
        knownImages.find((img) => img.id === photoId)?.originalFilename ??
        "Photo",
    }),
    [knownImages],
  );
  const openAlbum =
    view.kind === "album"
      ? (albums.albums.find((a) => a.id === view.id) ?? null)
      : null;
  // An album counts every photo in it, including the ones the grid leaves out
  // while their files are on their way, so an album of such photos reads
  // neither empty nor short (PHOTOS-SHARE-069).
  const membersOf = useCallback(
    (albumId: string) =>
      knownImages.filter((img) => img.albumIds?.includes(albumId)),
    [knownImages],
  );
  const shownMembersOf = useCallback(
    (albumId: string) =>
      shownKnown.filter((img) => img.albumIds?.includes(albumId)),
    [shownKnown],
  );

  // The grid shows the library, or one album's members in the library's order.
  const displayImages = openAlbum ? shownMembersOf(openAlbum.id) : shownLibrary;
  // The same list with the photos that have no file yet. It counts the album,
  // decides whether it is empty, and keeps a photo opened directly open while
  // its file is on its way.
  const allDisplayImages = openAlbum ? membersOf(openAlbum.id) : libraryImages;
  // Photos that all wait for their files leave the grid with nothing to show,
  // and neither "empty" message would be true.
  const onlyWaiting = displayImages.length === 0 && allDisplayImages.length > 0;
  const shownIds = React.useMemo(
    () => displayImages.map((img) => img.id),
    [displayImages],
  );
  const shownIdSet = React.useMemo(() => new Set(shownIds), [shownIds]);

  // An album deleted elsewhere, or by this page, leaves for the albums tab.
  useEffect(() => {
    if (view.kind === "album" && !albums.loading && !openAlbum)
      setView({ kind: "albums" });
  }, [view, albums.loading, openAlbum]);

  // The grid displays originals, so the clicked tile already *is* the record
  // the viewer wants. There is no thumbnail-to-parent hop to make.
  const selectedIndex = photoId
    ? allDisplayImages.findIndex((img) => img.id === photoId)
    : -1;
  // A photo opened by a link, or outside the open album, still opens over
  // the library.
  const linkedIndex =
    photoId && selectedIndex < 0
      ? libraryImages.findIndex((img) => img.id === photoId)
      : -1;
  const stepList = selectedIndex >= 0 ? allDisplayImages : libraryImages;
  const stepIndex = selectedIndex >= 0 ? selectedIndex : linkedIndex;
  // A photo from beyond the loaded pages opens too, and has no neighbours yet:
  // the page does not know the photos beside it.
  const selectedImage =
    stepIndex >= 0
      ? stepList[stepIndex]
      : (knownImages.find((img) => img.id === photoId) ?? null);
  // The viewer steps through the same photos the grid shows, in the same
  // order, so the arrow keys land on the tile beside the one that was opened.
  const { previous: previousImage, next: nextImage } = stepNeighbours(
    stepList,
    stepIndex,
    withoutFile,
  );

  // The viewer goes on past the loaded photos. It asks for the next page a few
  // photos early, so that the next photo is there when the member steps to it.
  const { loadMore } = pages;
  const nearLoadedEnd =
    stepList === libraryImages &&
    stepIndex >= 0 &&
    (nextImage === null || stepIndex >= stepList.length - VIEWER_LOADS_AHEAD);
  useEffect(() => {
    if (nearLoadedEnd) loadMore();
  }, [nearLoadedEnd, loadMore, state.nextCursor]);

  // A member can ask for the next photo before its page is here. The viewer
  // then moves on once the page arrives, unless the member did anything else
  // meanwhile or the page said that photos cannot load.
  const nextOnItsWay =
    stepList === libraryImages && stepIndex >= 0 && !nextImage && hasMore;
  const cannotLoad = pages.error !== null || refusal !== null;
  const [movingOnFrom, setMovingOnFrom] = useState<string | null>(null);
  useEffect(() => {
    if (movingOnFrom === null) return;
    if (movingOnFrom === photoId && nextOnItsWay && !cannotLoad) {
      // Captured, so that a second "next" is forgotten here before the viewer
      // hears it and asks again.
      const forget = () => setMovingOnFrom(null);
      window.addEventListener("click", forget, true);
      window.addEventListener("keydown", forget, true);
      return () => {
        window.removeEventListener("click", forget, true);
        window.removeEventListener("keydown", forget, true);
      };
    }
    setMovingOnFrom(null);
    if (movingOnFrom === photoId && nextImage) step(nextImage.id);
  }, [movingOnFrom, photoId, nextOnItsWay, cannotLoad, nextImage, step]);

  const freshness = usePhotoFreshness({
    onInitialLoad: (images, nextCursor) =>
      dispatch({ type: "ADD_PAGE", images, nextCursor }),
    onMerge: (images) => pages.change({ type: "UPSERT_IMAGES", images }),
    onRemove: (ids) => pages.change({ type: "REMOVE_IMAGES", ids }),
    onReadAgain: pages.readAgain,
    onLoadingChange: (loading) => dispatch({ type: "SET_LOADING", loading }),
    onError: setError,
    onRefusal: setRefusal,
    onPolicies: (policies) => dispatch({ type: "SET_POLICIES", policies }),
    refreshActiveResolutions: () => resolutionCache.refreshPending(),
  });

  useEffect(() => {
    resolutionCache.retainRecords(new Set(originals.map((image) => image.id)));
  }, [originals, resolutionCache]);

  const handleFileSelected = async (file: File) => {
    setAdding(true);
    setError(null);
    setNotice(null);
    try {
      const fileName = file.name;
      const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
      const mimeType =
        IMAGE_EXTENSIONS[ext] ?? file.type ?? "application/octet-stream";

      const buf = await file.arrayBuffer();
      const fileBytes = new Uint8Array(buf);
      const { record, deduped } = await addPhotoFromPath(
        fileName,
        fileBytes,
        mimeType,
        fileName,
      );
      // UPSERT (not APPEND) so a dedup hit — which returns the already-listed
      // record — doesn't add a duplicate row to the grid.
      pages.change({
        type: "UPSERT_IMAGES",
        images: [photoRecordToAppImage(record, null)],
      });

      if (deduped) {
        setNotice(
          `"${fileName}" is already in your photos — nothing was added.`,
        );
      }
      // Re-read the record through Photos' library route so it carries an
      // explicit rendition decision. Locally, the supervised sweep owns the
      // work. In the cloud, the pending decision makes the visible tile ask
      // the bounded on-demand scheduler for the rung it needs.
      freshness.kick();
    } catch (err) {
      console.error("[photos] Upload failed:", err);
      if (err instanceof AppNotAllowedError) setRefusal(err.message);
      else setError(err instanceof Error ? err.message : "Failed to add photo");
    } finally {
      setAdding(false);
    }
  };

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const handleAddClick = () => {
    fileInputRef.current?.click();
  };

  const getFullSizeSrc = useFullSizeUrlCache();

  return (
    <PhotoUrlProvider
      getThumbnailSrc={getFullSizeSrc}
      getFullSizeSrc={getFullSizeSrc}
    >
      <div
        style={{
          minHeight: "100vh",
          background: "#111",
          color: "#fff",
          fontFamily: "sans-serif",
        }}
      >
        {/* Hidden file input */}
        <input
          ref={fileInputRef}
          type="file"
          accept={Object.keys(IMAGE_EXTENSIONS)
            .map((e) => `.${e}`)
            .join(",")}
          style={{ display: "none" }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFileSelected(file);
            e.target.value = "";
          }}
        />

        {/* Toolbar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "12px 20px",
            borderBottom: "1px solid rgba(255,255,255,0.1)",
            position: "sticky",
            top: 0,
            background: "#111",
            zIndex: 100,
            // Slides out of view rather than disappearing, so the direction it
            // went is visible and the way to get it back is obvious.
            transform: headerHidden ? "translateY(-100%)" : "translateY(0)",
            transition: reducedMotion ? undefined : "transform 220ms ease",
          }}
        >
          {/* The two tabs stand in for the title: the app's name is the
              library tab, so the header gains no width at phone size. */}
          <nav
            aria-label="Views"
            style={{ display: "flex", alignItems: "baseline", gap: 14 }}
          >
            <button
              type="button"
              aria-current={view.kind === "library" ? "page" : undefined}
              onClick={() => setView({ kind: "library" })}
              style={tabStyle(view.kind === "library")}
            >
              Photos
            </button>
            <button
              type="button"
              aria-current={view.kind !== "library" ? "page" : undefined}
              onClick={() => setView({ kind: "albums" })}
              style={tabStyle(view.kind !== "library")}
            >
              Albums
            </button>
          </nav>

          {/* Three things, at every width. Everything else lives behind the
              gear, because a phone-width header cannot hold more than this and
              a desktop header that only just fits is one addition from not
              fitting either. */}
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {refusal === null ? (
              <button
                onClick={handleAddClick}
                disabled={adding}
                style={{
                  ...toolbarButtonStyle,
                  background: "rgba(255,255,255,0.15)",
                }}
              >
                {adding
                  ? FORCE_REMOTE
                    ? "Uploading…"
                    : "Adding…"
                  : FORCE_REMOTE
                    ? "Upload Photo"
                    : "Add Photo"}
              </button>
            ) : null}

            <SettingsMenu
              layout={layout}
              onLayoutChange={setLayout}
              onSignOut={FORCE_REMOTE ? () => void signOut() : null}
              offerCoverImage={refusal === null}
              onOpenFaces={FORCE_REMOTE ? null : () => setShowVision(true)}
              adminStorageUrl={FORCE_REMOTE ? null : LOCAL_ADMIN_STORAGE_URL}
            />
          </div>
        </div>

        {(error ?? pages.error) && (
          <div
            // An error is the more urgent of the two banners, and the notice
            // beside it already announces itself. Without a role this one was
            // silent to a screen reader.
            role="alert"
            style={{
              padding: "8px 20px",
              background: "rgba(220,50,50,0.15)",
              color: "#f88",
              fontSize: 13,
              borderBottom: "1px solid rgba(220,50,50,0.3)",
            }}
          >
            {error ?? pages.error}
          </div>
        )}

        {notice && (
          <div
            role="status"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              padding: "8px 20px",
              background: "rgba(255,200,60,0.12)",
              color: "#ffd86b",
              fontSize: 13,
              borderBottom: "1px solid rgba(255,200,60,0.3)",
            }}
          >
            <span>{notice}</span>
            <button
              onClick={() => setNotice(null)}
              aria-label="Dismiss"
              style={{
                background: "transparent",
                border: "none",
                color: "inherit",
                cursor: "pointer",
                fontSize: 16,
                lineHeight: 1,
              }}
            >
              ×
            </button>
          </div>
        )}

        {view.kind === "library" && refusal === null ? (
          <CoverImageBanner />
        ) : null}

        {refusal !== null ? (
          <p
            role="alert"
            style={{ padding: "24px 16px", color: "#888", margin: 0 }}
          >
            {refusal}
          </p>
        ) : view.kind === "albums" ? (
          <AlbumsView
            albums={albums.albums}
            membersOf={membersOf}
            shownMembersOf={shownMembersOf}
            linkedAlbumIds={albums.linkedAlbumIds}
            photosKnown={pages.albumPhotosKnown}
            loading={albums.loading}
            error={albums.error}
            onOpen={(album) => setView({ kind: "album", id: album.id })}
            onCreate={async (title) => {
              const album = await albums.create(title);
              setView({ kind: "album", id: album.id });
            }}
          />
        ) : (
          <SelectionProvider key={openAlbum?.id ?? "library"} order={shownIds}>
            {openAlbum ? (
              <AlbumHeader
                key={openAlbum.id}
                album={openAlbum}
                count={pages.albumPhotosKnown ? allDisplayImages.length : null}
                linked={albums.linkedAlbumIds.has(openAlbum.id)}
                onBack={() => setView({ kind: "albums" })}
                onRename={(title) => albums.rename(openAlbum, title)}
                checkLink={() => albums.checkAlbumLink(openAlbum.id)}
                onDelete={async () => {
                  if (!(await albumDeletion.deleteAlbum(openAlbum))) return;
                  // The member may have opened something else by now.
                  setView((now) =>
                    now.kind === "album" && now.id === openAlbum.id
                      ? { kind: "albums" }
                      : now,
                  );
                  setLinkDialogFor((now) =>
                    now?.kind === "album" && now.album.id === openAlbum.id
                      ? null
                      : now,
                  );
                }}
                onPublicLink={() =>
                  setLinkDialogFor({ kind: "album", album: openAlbum })
                }
              />
            ) : null}
            {openAlbum && allDisplayImages.length === 0 && pages.albumPhotosKnown ? (
              <p style={{ padding: "24px 16px", color: "#888", margin: 0 }}>
                This album is empty. Select photos in the library and choose
                "Add to album…".
              </p>
            ) : onlyWaiting && (openAlbum || !hasMore) ? null : (
              <PhotoGrid
                images={displayImages}
                loading={
                  state.loading ||
                  (openAlbum ? !pages.albumPhotosKnown : pages.loadingMore)
                }
                loaded={state.loaded}
                hasMore={!openAlbum && hasMore}
                onLoadMore={loadMore}
                onSelect={open}
                rowHeight={layout.rowHeight}
                groupByDate={layout.groupByDate}
                edgeToEdge={narrow}
              />
            )}
            <SelectionLayer
              shownIds={shownIdSet}
              album={openAlbum}
              albums={albums}
              onShareAlbum={(album) => {
                setView({ kind: "album", id: album.id });
                setLinkDialogFor({ kind: "album", album });
              }}
              onSharePhoto={(photoId) =>
                setLinkDialogFor(photoSubject(photoId))
              }
            />
          </SelectionProvider>
        )}

        {linkDialogFor && refusal === null ? (
          <PublicLinkDialog
            key={linkDialogKey(linkDialogFor)}
            subject={linkDialogFor}
            state={albums.links}
            link={
              linkDialogFor.kind === "album"
                ? albums.linkOf(linkDialogFor.album.id)
                : albums.photoLinkOf(linkDialogFor.photoId)
            }
            actions={{
              create: (input) =>
                linkDialogFor.kind === "album"
                  ? albums.createLink(linkDialogFor.album, input)
                  : albums.createPhotoLink(linkDialogFor.photoId, input),
              changeLifetime: albums.changeLinkLifetime,
              replace: albums.replaceLink,
              stop: albums.stopLink,
            }}
            onRefresh={albums.reloadLinks}
            onClose={() => setLinkDialogFor(null)}
          />
        ) : null}
        {refusal === null ? albumDeletion.dialog : null}

        {selectedImage && refusal === null && (
          <PhotoViewer
            image={selectedImage}
            onClose={close}
            onShareLink={() => setLinkDialogFor(photoSubject(selectedImage.id))}
            onPrevious={
              previousImage ? () => step(previousImage.id) : undefined
            }
            onNext={
              nextImage
                ? () => step(nextImage.id)
                : nextOnItsWay
                  ? () => {
                      setMovingOnFrom(photoId);
                      loadMore();
                    }
                  : undefined
            }
            // The viewer owns the confirmation and the refusal message; the library
            // state is this component's, like every other dispatch here. The grid
            // drops the row without refetching, which is what `OPTIMISTIC_DELETE`
            // means — the server has already agreed by the time this runs.
            onDelete={async () => {
              await deletePhoto(selectedImage.id);
              pages.change({ type: "OPTIMISTIC_DELETE", id: selectedImage.id });
              close();
            }}
          />
        )}

        {showVision && (
          <VisionPanel
            onClose={() => setShowVision(false)}
            onOpenPeople={() => {
              setShowVision(false);
              setShowPeople(true);
            }}
          />
        )}

        {showPeople && <PeopleView onClose={() => setShowPeople(false)} />}
      </div>
    </PhotoUrlProvider>
  );
}

export function App() {
  return (
    <AuthGate>
      <PhotoProvider>
        <ResolutionBoundary />
      </PhotoProvider>
    </AuthGate>
  );
}

function ResolutionBoundary() {
  const { state } = usePhotoContext();
  return (
    <RenditionResolutionProvider policies={state.policies}>
      {/* Above PhotosAppInner so the banner over the list and the controls in
          the settings menu read and write one piece of cover state. */}
      <CoverImageProvider>
        <PhotosAppInner />
      </CoverImageProvider>
    </RenditionResolutionProvider>
  );
}

function tabStyle(active: boolean): React.CSSProperties {
  return {
    background: "none",
    border: "none",
    padding: 0,
    cursor: "pointer",
    fontWeight: 700,
    fontSize: 17,
    letterSpacing: "-0.02em",
    color: active ? "#fff" : "#777",
  };
}

const toolbarButtonStyle: React.CSSProperties = {
  background: "rgba(255,255,255,0.08)",
  border: "1px solid rgba(255,255,255,0.15)",
  color: "#ddd",
  borderRadius: 4,
  padding: "6px 14px",
  cursor: "pointer",
  fontSize: 13,
};
