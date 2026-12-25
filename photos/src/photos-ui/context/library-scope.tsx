/**
 * Another member's photo among the own ones.
 *
 * Each library keeps its sizes and its links in a tree of its own, so that no
 * cache serves two of them. A photo of another member in the own timeline must
 * therefore read through that member's tree. `LibraryScope` hands it the right
 * caches, and the id of the view, which turns every control that writes off.
 */
import React, { createContext, useContext } from "react";
import { LibraryViewProvider, useViewId } from "@/lib/library-view";
import type { RenditionResolutionCache } from "@/lib/rendition-resolution-client";
import { PhotoUrlProvider, usePhotoUrls } from "./photo-url-context";
import { ResolutionCacheProvider, useRenditionResolutionCache } from "./rendition-resolution-context";

export interface LibraryCaches {
  readonly sizes: RenditionResolutionCache;
  readonly getFullSizeSrc: (imageId: string) => string | null;
}

const CachesContext = createContext<ReadonlyMap<string, LibraryCaches>>(new Map());

/** The caches of the other libraries, by the id of the view. */
export const OtherCachesProvider = CachesContext.Provider;

/**
 * `children` for a photo of the view `viewId`, or of the own library for null.
 * Nothing once the view has gone. The own library passes through the same
 * elements, so a step from one library to the other keeps the viewer open.
 */
export function LibraryScope({ viewId, children }: { viewId: string | null; children: React.ReactNode }) {
  const others = useContext(CachesContext);
  const around = useViewId();
  const aroundSizes = useRenditionResolutionCache();
  const aroundUrls = usePhotoUrls();
  // Inside of the library's own tree, everything is there already.
  const other = viewId === null || viewId === around ? null : others.get(viewId);
  if (other === undefined) return null;
  return (
    <LibraryViewProvider value={viewId ?? around}>
      <ResolutionCacheProvider value={other?.sizes ?? aroundSizes}>
        <PhotoUrlProvider
          getThumbnailSrc={other?.getFullSizeSrc ?? aroundUrls.getThumbnailSrc}
          getFullSizeSrc={other?.getFullSizeSrc ?? aroundUrls.getFullSizeSrc}
        >
          {children}
        </PhotoUrlProvider>
      </ResolutionCacheProvider>
    </LibraryViewProvider>
  );
}
