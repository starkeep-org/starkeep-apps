/**
 * Another member's photos and albums, in a place of their own.
 *
 * The grid, the albums and the viewer are the ones of the own library. They
 * read through the view (`useViewId`) and get no control that writes. The
 * place mounts in a tree of its own, so it shares no list, no size and no link
 * with the own library, and only one of the two asks for changes.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlbumsView,
  PhotoGrid,
  PhotoProvider,
  PhotoUrlProvider,
  PhotoViewer,
  RenditionResolutionProvider,
  usePhotoContext,
  useRecordsWithoutFile,
  useRenditionResolutionCache,
} from "@/photos-ui";
import { buttonStyle } from "./photos-ui/components/albums/modal";
import { compareCaptureOrder } from "@/photos-lib/client";
import { useListLayoutPreferences } from "./lib/list-layout-preferences";
import { LibraryViewProvider } from "./lib/library-view";
import { usePhotoRoute } from "./lib/photo-route";
import { SettingsMenu } from "./lib/SettingsMenu";
import { withinPages, withoutRecords } from "./lib/shown-photos";
import { signOut } from "./lib/sign-out";
import { useFullSizeUrlCache } from "./lib/use-full-size-url-cache";
import { useNarrowViewport } from "./lib/use-narrow-viewport";
import { usePhotoFreshness } from "./lib/usePhotoFreshness";
import { usePhotoPages } from "./lib/use-photo-pages";
import { useViewedAlbums } from "./lib/use-viewed-albums";
import { useViewerSteps } from "./lib/use-viewer-steps";

type Shown = { kind: "library" } | { kind: "albums" } | { kind: "album"; id: string };

const NO_LINKS: ReadonlySet<string> = new Set();

interface Props {
  viewId: string;
  /** Null until the list of views has loaded, and for a view that is not in it. */
  ownerEmail: string | null;
  onBack: () => void;
}

export function ViewedLibrary(props: Props) {
  return (
    <LibraryViewProvider value={props.viewId}>
      <PhotoProvider>
        <Sizes>
          <Place {...props} />
        </Sizes>
      </PhotoProvider>
    </LibraryViewProvider>
  );
}

function Sizes({ children }: { children: React.ReactNode }) {
  const { state } = usePhotoContext();
  return <RenditionResolutionProvider policies={state.policies}>{children}</RenditionResolutionProvider>;
}

function Place({ viewId, ownerEmail, onBack }: Props) {
  const { state, dispatch } = usePhotoContext();
  const sizes = useRenditionResolutionCache();
  const withoutFile = useRecordsWithoutFile();
  const [layout, setLayout] = useListLayoutPreferences();
  const narrow = useNarrowViewport();
  const [error, setError] = useState<string | null>(null);
  /** Why nothing shows: the view has ended, or the cloud refuses this account. */
  const [refusal, setRefusal] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown>({ kind: "library" });
  const { photoId, open, step, close } = usePhotoRoute();

  const pages = usePhotoPages({
    // The albums' photos are not part of this list: `useViewedAlbums` holds them.
    albumsShown: false,
    openPhotoId: photoId,
    refused: refusal !== null,
    onRefusal: setRefusal,
    onMissing: close,
  });
  const albums = useViewedAlbums(viewId, shown.kind !== "library", setRefusal);
  usePhotoFreshness({
    onInitialLoad: (images, nextCursor) => dispatch({ type: "ADD_PAGE", images, nextCursor }),
    onMerge: (images) => pages.change({ type: "UPSERT_IMAGES", images }),
    onRemove: (ids) => {
      pages.change({ type: "REMOVE_IMAGES", ids });
      albums.forget(ids);
    },
    onReadAgain: pages.readAgain,
    onLoadingChange: (loading) => dispatch({ type: "SET_LOADING", loading }),
    onError: setError,
    onRefusal: (sentence) => {
      setRefusal(sentence);
      if (sentence === null) setError(null);
    },
    onPolicies: (policies) => dispatch({ type: "SET_POLICIES", policies }),
    refreshActiveResolutions: () => sizes.refreshPending(),
  });

  const known = useMemo(
    () => state.images.filter((img) => img.parentId === null).sort(compareCaptureOrder),
    [state.images],
  );
  const hasMore = state.nextCursor !== null;
  const library = useMemo(() => withinPages(known, state.pageEnd, hasMore), [known, state.pageEnd, hasMore]);
  const openAlbum = shown.kind === "album" ? (albums.albums.find((a) => a.id === shown.id) ?? null) : null;
  const membersOf = useCallback(
    (albumId: string) => albums.photos.filter((img) => img.albumIds?.includes(albumId)),
    [albums.photos],
  );
  const all = openAlbum ? membersOf(openAlbum.id) : library;
  const grid = withoutRecords(all, withoutFile);

  useEffect(() => {
    sizes.retainRecords(new Set([...known, ...albums.photos].map((img) => img.id)));
  }, [known, albums.photos, sizes]);

  const viewer = useViewerSteps({
    photoId,
    list: all,
    library,
    known: openAlbum ? albums.photos : known,
    hidden: withoutFile,
    nextCursor: state.nextCursor,
    cannotLoad: pages.error !== null || refusal !== null,
    loadMore: pages.loadMore,
    step,
  });
  const getFullSizeSrc = useFullSizeUrlCache();
  const banner = error ?? pages.error;

  return (
    <PhotoUrlProvider getThumbnailSrc={getFullSizeSrc} getFullSizeSrc={getFullSizeSrc}>
      <div style={{ minHeight: "100vh", background: "#111", color: "#fff", fontFamily: "sans-serif" }}>
        <header style={headerStyle}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flexWrap: "wrap" }}>
            <button type="button" style={buttonStyle} onClick={onBack}>
              ← Your photos
            </button>
            <h1 style={{ margin: 0, fontSize: 15, minWidth: 0, overflowWrap: "anywhere" }}>{ownerEmail}</h1>
            <nav aria-label="Views" style={{ display: "flex", gap: 14 }}>
              <Tab active={shown.kind === "library"} onClick={() => setShown({ kind: "library" })}>
                Photos
              </Tab>
              <Tab active={shown.kind !== "library"} onClick={() => setShown({ kind: "albums" })}>
                Albums
              </Tab>
            </nav>
          </div>
          <SettingsMenu
            layout={layout}
            onLayoutChange={setLayout}
            onSignOut={() => void signOut()}
            offerCoverImage={false}
            onOpenFaces={null}
            adminStorageUrl={null}
          />
        </header>

        {banner && refusal === null ? (
          <div role="alert" style={{ padding: "8px 20px", background: "rgba(220,50,50,0.15)", color: "#f88", fontSize: 13 }}>
            {banner}
          </div>
        ) : null}

        {refusal !== null ? (
          <p role="alert" style={{ padding: "24px 16px", color: "#888", margin: 0 }}>
            {refusal}
          </p>
        ) : shown.kind === "library" || openAlbum ? (
          <>
            {openAlbum ? (
              <div style={{ padding: "12px 16px 0", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <button type="button" style={buttonStyle} onClick={() => setShown({ kind: "albums" })}>
                  ← Albums
                </button>
                <h2 style={{ margin: 0, fontSize: 20 }}>{openAlbum.title}</h2>
                <span style={{ fontSize: 13, color: "#888" }}>
                  {all.length} {all.length === 1 ? "photo" : "photos"}
                </span>
              </div>
            ) : null}
            {openAlbum && all.length === 0 ? (
              <p style={{ padding: "24px 16px", color: "#888", margin: 0 }}>This album is empty.</p>
            ) : state.loaded && library.length === 0 && !hasMore ? (
              <p style={{ padding: "24px 16px", color: "#888", margin: 0 }}>No photos yet.</p>
            ) : (
              <PhotoGrid
                images={grid}
                loading={state.loading || (!openAlbum && pages.loadingMore)}
                loaded={state.loaded}
                hasMore={!openAlbum && hasMore}
                onLoadMore={pages.loadMore}
                onSelect={open}
                rowHeight={layout.rowHeight}
                groupByDate={layout.groupByDate}
                edgeToEdge={narrow}
              />
            )}
          </>
        ) : (
          <AlbumsView
            albums={albums.albums}
            membersOf={membersOf}
            shownMembersOf={(albumId) => withoutRecords(membersOf(albumId), withoutFile)}
            linkedAlbumIds={NO_LINKS}
            loading={albums.loading}
            error={albums.failed ? "The albums could not load. Trying again…" : null}
            onOpen={(album) => setShown({ kind: "album", id: album.id })}
          />
        )}

        {viewer.image && refusal === null ? (
          <PhotoViewer image={viewer.image} onClose={close} onPrevious={viewer.onPrevious} onNext={viewer.onNext} />
        ) : null}
      </div>
    </PhotoUrlProvider>
  );
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontWeight: 700, fontSize: 15, color: active ? "#fff" : "#777" }}
    >
      {children}
    </button>
  );
}

const headerStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
  padding: "12px 20px",
  borderBottom: "1px solid rgba(255,255,255,0.1)",
  position: "sticky",
  top: 0,
  background: "#111",
  zIndex: 100,
};
