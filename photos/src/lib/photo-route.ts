/**
 * The open photo, kept in the URL.
 *
 * The viewer used to be React state alone, so Back left the app instead of
 * closing it, and an open photo could be neither linked nor reloaded. The URL is
 * now the one place the open photo lives: `/photo/<id>` shows it over the grid,
 * and `/` shows the grid alone. A hook rather than a router, for the reason
 * `src/client-routes.ts` gives.
 *
 * Three moves, and each one writes history differently:
 *
 *   - Opening a photo from the grid pushes an entry, so Back closes the viewer.
 *   - Stepping to the previous or next photo replaces the entry. Back closes the
 *     viewer in one step rather than walking through every photo seen (decision 6
 *     in `~/projects/starkeep/triage-managed-login-followups-2026-10-28.md`).
 *   - Closing goes back when this page pushed the entry, so the closed photo sits
 *     ahead in history for Forward rather than behind for Back. A photo reached
 *     by a link has no grid behind it in history, so closing one replaces the
 *     entry with `/` instead of leaving the app.
 *
 * A photo of another member's library carries the view beside it, as
 * `/photo/<id>?view=<viewId>`: the same file has the same id in both libraries.
 */

import { useCallback, useEffect, useState } from "react";
import { PHOTO_ROUTE_PREFIX } from "../client-routes";
import { BASE_PATH, appRelativePath, withBasePath } from "./base-path";
import { isViewId } from "./library-address";
import { useViewId } from "./library-view";

/** `history.state` on an entry this page pushed by opening a photo. */
const PUSHED = { photosViewer: "pushed" } as const;

const APP_HOME = BASE_PATH || "/";

const inView = (path: string, viewId: string | null) => (viewId === null ? path : `${path}?view=${viewId}`);

export function photoPath(id: string, viewId: string | null = null): string {
  return inView(withBasePath(PHOTO_ROUTE_PREFIX + encodeURIComponent(id)), viewId);
}

/** The view that an address names, or null for the member's own library. */
export function viewIdFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get("view");
  return id !== null && isViewId(id) ? id : null;
}

/**
 * Which library the address names, and how to go to another one. With
 * `together`, one page shows every library, and the address of a view leads to it.
 */
export function useLibraryRoute(together: boolean): { viewId: string | null; openLibrary: (viewId: string | null) => void } {
  const [viewId, setViewId] = useState(() => viewIdFromSearch(window.location.search));
  useEffect(() => {
    const onPopState = () => setViewId(viewIdFromSearch(window.location.search));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  useEffect(() => {
    if (!together || viewId === null) return;
    setViewId(null);
    // The address of a photo stays, because the page opens the photo.
    if (photoIdFromPath(window.location.pathname) === null) window.history.replaceState(null, "", APP_HOME);
  }, [together, viewId]);
  const openLibrary = useCallback((id: string | null) => {
    window.history.pushState(null, "", inView(APP_HOME, id));
    setViewId(id);
  }, []);
  return { viewId: together ? null : viewId, openLibrary };
}

/** The photo a pathname names, or null for any path that is not `/photo/<id>`. */
export function photoIdFromPath(pathname: string): string | null {
  const path = appRelativePath(pathname);
  if (!path.startsWith(PHOTO_ROUTE_PREFIX)) return null;
  const segment = path.slice(PHOTO_ROUTE_PREFIX.length);
  if (!segment || segment.includes("/")) return null;
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function pushedHere(): boolean {
  const state = window.history.state as { photosViewer?: unknown } | null;
  return state?.photosViewer === PUSHED.photosViewer;
}

export interface PhotoRoute {
  photoId: string | null;
  /** The view that the photo's address names, or null for a photo of the own library. */
  photoViewId: string | null;
  /** `of` is the view of a photo of another library, on a page that shows several. */
  open: (id: string, of?: string | null) => void;
  step: (id: string, of?: string | null) => void;
  close: () => void;
}

/** With `together`, the page shows the photos of every library, and opens each of them. */
export function usePhotoRoute({ together = false }: { together?: boolean } = {}): PhotoRoute {
  const viewId = useViewId();
  // Back can lead to a photo of another library. That one is not this hook's.
  const read = useCallback(() => {
    const of = viewIdFromSearch(window.location.search);
    return { photoId: together || of === viewId ? photoIdFromPath(window.location.pathname) : null, photoViewId: of };
  }, [viewId, together]);
  const [{ photoId, photoViewId }, setPhoto] = useState(read);

  useEffect(() => {
    const onPopState = () => setPhoto(read());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [read]);

  const open = useCallback((id: string, of: string | null = viewId) => {
    window.history.pushState(PUSHED, "", photoPath(id, of));
    setPhoto({ photoId: id, photoViewId: of });
  }, [viewId]);

  const step = useCallback((id: string, of: string | null = viewId) => {
    // The entry's state carries over, so a photo stepped to from one opened in
    // the grid still closes with Back.
    window.history.replaceState(window.history.state, "", photoPath(id, of));
    setPhoto({ photoId: id, photoViewId: of });
  }, [viewId]);

  const close = useCallback(() => {
    if (pushedHere()) window.history.back();
    else window.history.replaceState(null, "", inView(APP_HOME, viewId));
    // Set now rather than on the `popstate` that `back()` fires later, so a
    // caller that closes from an effect does not close twice before it lands.
    setPhoto({ photoId: null, photoViewId: viewId });
  }, [viewId]);

  return { photoId, photoViewId, open, step, close };
}
