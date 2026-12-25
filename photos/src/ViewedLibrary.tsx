/**
 * Another member's photos and albums, in a place of their own.
 *
 * The grid, the albums and the viewer are the ones of the own library. They
 * read through the view (`useViewId`) and get no control that writes. The
 * place mounts in a tree of its own, so it shares no list, no size and no link
 * with the own library, and only one of the two asks for changes.
 */
import React, { useState } from "react";
import {
  AlbumsView,
  PhotoGrid,
  PhotoProvider,
  PhotoUrlProvider,
  PhotoViewer,
  RenditionResolutionProvider,
  usePhotoContext,
} from "@/photos-ui";
import { buttonStyle } from "./photos-ui/components/albums/modal";
import { type ListLayoutPreferences, useListLayoutPreferences } from "./lib/list-layout-preferences";
import { LibraryViewProvider } from "./lib/library-view";
import { usePhotoRoute } from "./lib/photo-route";
import { SettingsMenu } from "./lib/SettingsMenu";
import { withoutRecords } from "./lib/shown-photos";
import { signOut } from "./lib/sign-out";
import { useNarrowViewport } from "./lib/use-narrow-viewport";
import { useViewedLibrary, type ViewedLibraryState } from "./lib/use-viewed-library";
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
    <ViewedLibraryTree viewId={props.viewId}>
      <Place {...props} />
    </ViewedLibraryTree>
  );
}

/** The list, the sizes and the links of one view, apart from every other library. */
export function ViewedLibraryTree({ viewId, children }: { viewId: string; children: React.ReactNode }) {
  return (
    <LibraryViewProvider value={viewId}>
      <PhotoProvider>
        <Sizes>{children}</Sizes>
      </PhotoProvider>
    </LibraryViewProvider>
  );
}

function Sizes({ children }: { children: React.ReactNode }) {
  const { state } = usePhotoContext();
  return <RenditionResolutionProvider policies={state.policies}>{children}</RenditionResolutionProvider>;
}

function Place({ viewId, ownerEmail, onBack }: Props) {
  const [layout, setLayout] = useListLayoutPreferences();
  const narrow = useNarrowViewport();
  const [shown, setShown] = useState<Shown>({ kind: "library" });
  const { photoId, open, step, close } = usePhotoRoute();
  const viewed = useViewedLibrary({
    viewId,
    openPhotoId: photoId,
    onMissing: close,
    albumsOpen: shown.kind !== "library",
  });
  const { state, library, hasMore, pages, albums, withoutFile, getFullSizeSrc, refusal } = viewed;
  const openAlbumId = shown.kind === "album" ? shown.id : null;
  const inAlbum = albums.albums.some((a) => a.id === openAlbumId);

  const viewer = useViewerSteps({
    photoId,
    list: inAlbum ? albums.membersOf(openAlbumId!) : library,
    library,
    known: inAlbum ? albums.photos : viewed.known,
    hidden: withoutFile,
    nextCursor: state.nextCursor,
    cannotLoad: pages.error !== null || refusal !== null,
    loadMore: pages.loadMore,
    step,
  });
  const banner = viewed.error ?? pages.error;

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
        ) : shown.kind !== "library" ? (
          <ViewedAlbums
            viewed={viewed}
            openId={openAlbumId}
            onOpen={(id) => setShown(id === null ? { kind: "albums" } : { kind: "album", id })}
            onSelect={open}
            layout={layout}
            narrow={narrow}
          />
        ) : state.loaded && library.length === 0 && !hasMore ? (
          <p style={{ padding: "24px 16px", color: "#888", margin: 0 }}>No photos yet.</p>
        ) : (
          <PhotoGrid
            images={withoutRecords(library, withoutFile)}
            loading={state.loading || pages.loadingMore}
            loaded={state.loaded}
            hasMore={hasMore}
            onLoadMore={pages.loadMore}
            onSelect={open}
            rowHeight={layout.rowHeight}
            groupByDate={layout.groupByDate}
            edgeToEdge={narrow}
          />
        )}

        {viewer.image && refusal === null ? (
          <PhotoViewer image={viewer.image} onClose={close} onPrevious={viewer.onPrevious} onNext={viewer.onNext} />
        ) : null}
      </div>
    </PhotoUrlProvider>
  );
}

/** The albums of a view, or the photos of the open one. Neither offers a control that writes. */
export function ViewedAlbums({
  viewed: { albums, withoutFile },
  openId,
  onOpen,
  onSelect,
  layout,
  narrow,
}: {
  viewed: ViewedLibraryState;
  openId: string | null;
  /** Open an album, or with null the list of them. */
  onOpen: (albumId: string | null) => void;
  onSelect: (photoId: string) => void;
  layout: ListLayoutPreferences;
  narrow: boolean;
}) {
  const album = albums.albums.find((a) => a.id === openId);
  if (!album) {
    return (
      <AlbumsView
        albums={albums.albums}
        membersOf={albums.membersOf}
        shownMembersOf={(albumId) => withoutRecords(albums.membersOf(albumId), withoutFile)}
        linkedAlbumIds={NO_LINKS}
        loading={albums.loading}
        error={albums.failed ? "The albums could not load. Trying again…" : null}
        onOpen={(each) => onOpen(each.id)}
      />
    );
  }
  const photos = albums.membersOf(album.id);
  return (
    <>
      <div style={{ padding: "12px 16px 0", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <button type="button" style={buttonStyle} onClick={() => onOpen(null)}>
          ← Albums
        </button>
        <h2 style={{ margin: 0, fontSize: 20 }}>{album.title}</h2>
        <span style={{ fontSize: 13, color: "#888" }}>
          {photos.length} {photos.length === 1 ? "photo" : "photos"}
        </span>
      </div>
      {photos.length === 0 ? (
        <p style={{ padding: "24px 16px", color: "#888", margin: 0 }}>This album is empty.</p>
      ) : (
        <PhotoGrid
          images={withoutRecords(photos, withoutFile)}
          loading={false}
          loaded
          hasMore={false}
          onLoadMore={() => {}}
          onSelect={onSelect}
          rowHeight={layout.rowHeight}
          groupByDate={layout.groupByDate}
          edgeToEdge={narrow}
        />
      )}
    </>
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
