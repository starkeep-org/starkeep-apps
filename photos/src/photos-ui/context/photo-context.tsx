import React, { createContext, useContext, useReducer } from "react";
import { compareCaptureOrder, type AppImage } from "@/photos-lib/client";
import type { RenditionPolicies } from "@/photos-lib/rendition-policy";

export type PhotoAction =
  | { type: "ADD_PAGE"; images: AppImage[]; nextCursor: string | null }
  | { type: "REPLACE_IMAGES"; pages: AppImage[]; others: AppImage[]; nextCursor: string | null }
  | { type: "UPSERT_IMAGES"; images: AppImage[] }
  | { type: "OPTIMISTIC_UPDATE"; image: AppImage }
  | { type: "OPTIMISTIC_DELETE"; id: string }
  | { type: "REMOVE_IMAGES"; ids: string[] }
  | { type: "SET_LOADING"; loading: boolean }
  | { type: "SET_POLICIES"; policies: RenditionPolicies }
  | { type: "SET_ALBUM_MEMBERSHIP"; ids: readonly string[]; albumId: string; member: boolean }
  | { type: "FORGET_ALBUM"; albumId: string };

interface PhotoState {
  /**
   * Every photo this page knows: the pages loaded so far, and photos that came
   * another way, such as a change, an album's photo or a linked one. In no
   * order. `withinPages` picks the ones the grid shows.
   */
  images: AppImage[];
  /** Where the next page starts. Null once the last page is here. */
  nextCursor: string | null;
  /** The last photo of the last page, as it was when the page arrived. */
  pageEnd: AppImage | null;
  loading: boolean;
  /**
   * Whether a load of the library has succeeded at least once. Apart from
   * `loading`, which a failed first load also turns off: only a load that
   * succeeded and found nothing means the library is empty.
   */
  loaded: boolean;
  policies: RenditionPolicies | null;
}

/** `images` with `incoming` put in, each photo once, and never an older state over a newer one. */
function upsert(images: AppImage[], incoming: AppImage[]): AppImage[] {
  const byId = new Map(images.map((img) => [img.id, img]));
  for (const img of incoming) {
    const known = byId.get(img.id);
    if (!known || !(img.updatedAt < known.updatedAt)) byId.set(img.id, img);
  }
  return [...byId.values()];
}

/**
 * The last photo of `images`, or `end` when it lies further on. By the page's
 * own order rather than the last in the list: the server orders photos that
 * arrived within one millisecond more finely.
 */
function furthest(images: AppImage[], end: AppImage | null): AppImage | null {
  return images.reduce((last, img) => (last === null || compareCaptureOrder(img, last) > 0 ? img : last), end);
}

export function photoReducer(state: PhotoState, action: PhotoAction): PhotoState {
  switch (action.type) {
    case "ADD_PAGE":
      return {
        ...state,
        images: upsert(state.images, action.images),
        nextCursor: action.nextCursor,
        pageEnd: furthest(action.images, state.pageEnd),
        loaded: true,
      };
    case "REPLACE_IMAGES": {
      // Everything the page knows, read again: the loaded pages, and the photos
      // that it knows another way. A photo that is in neither has gone.
      const read = [...action.pages, ...action.others];
      const end = furthest(action.pages, null);
      const { pageEnd } = state;
      // A page that loaded meanwhile lies past the end of this reading.
      if (action.nextCursor !== null && end && pageEnd && compareCaptureOrder(pageEnd, end) > 0) {
        const loadedMeanwhile = state.images.filter(
          (img) => compareCaptureOrder(img, end) > 0 && compareCaptureOrder(img, pageEnd) <= 0,
        );
        return { ...state, images: upsert(loadedMeanwhile, read) };
      }
      return { ...state, images: upsert([], read), nextCursor: action.nextCursor, pageEnd: end };
    }
    case "UPSERT_IMAGES":
      return { ...state, images: upsert(state.images, action.images) };
    case "OPTIMISTIC_UPDATE":
      return {
        ...state,
        images: state.images.map((img) =>
          img.id === action.image.id ? action.image : img,
        ),
      };
    case "OPTIMISTIC_DELETE":
      return { ...state, images: state.images.filter((img) => img.id !== action.id) };
    case "REMOVE_IMAGES": {
      // Records deleted elsewhere. The open photo lives in the URL, and
      // `app.tsx` closes the viewer when the photo it names leaves the list.
      const gone = new Set(action.ids);
      if (!state.images.some((img) => gone.has(img.id))) return state;
      return { ...state, images: state.images.filter((img) => !gone.has(img.id)) };
    }
    case "SET_LOADING":
      return { ...state, loading: action.loading };
    case "SET_POLICIES":
      return { ...state, policies: action.policies };
    case "SET_ALBUM_MEMBERSHIP": {
      // The label write has already succeeded. The library delta follows
      // record changes, not label changes, so the list is updated here rather
      // than waiting for a reload to read the new labels.
      const ids = new Set(action.ids);
      return {
        ...state,
        images: state.images.map((img) => {
          if (!ids.has(img.id)) return img;
          const current = img.albumIds ?? [];
          const has = current.includes(action.albumId);
          if (has === action.member) return img;
          const albumIds = action.member
            ? [...current, action.albumId]
            : current.filter((id) => id !== action.albumId);
          return { ...img, albumIds };
        }),
      };
    }
    case "FORGET_ALBUM":
      return {
        ...state,
        images: state.images.map((img) =>
          img.albumIds?.includes(action.albumId)
            ? { ...img, albumIds: img.albumIds.filter((id) => id !== action.albumId) }
            : img,
        ),
      };
    default:
      return state;
  }
}

interface PhotoContextValue {
  state: PhotoState;
  dispatch: React.Dispatch<PhotoAction>;
}

const PhotoContext = createContext<PhotoContextValue | null>(null);

export function PhotoProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(photoReducer, {
    images: [],
    nextCursor: null,
    pageEnd: null,
    // An app that has not asked the server anything yet is loading, not empty.
    // Starting false meant the grid's `images.length === 0 && !loading` branch
    // was true from first paint until the first list call returned, so a cold
    // cloud load showed "No photos yet. Upload some to get started." to people
    // whose library was already there. The first fetchAll clears it.
    loading: true,
    loaded: false,
    policies: null,
  });

  return (
    <PhotoContext.Provider value={{ state, dispatch }}>
      {children}
    </PhotoContext.Provider>
  );
}

export function usePhotoContext(): PhotoContextValue {
  const ctx = useContext(PhotoContext);
  if (!ctx) throw new Error("usePhotoContext must be used within a PhotoProvider");
  return ctx;
}
