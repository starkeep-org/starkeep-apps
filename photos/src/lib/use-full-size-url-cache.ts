import { useCallback, useEffect, useRef, useState } from "react";
import { getPhotoFileUrls } from "./data-server-client";
import { useViewId } from "./library-view";
import { createUrlBatchLoader, type UrlBatchLoader } from "./url-batch-loader";

/** The links to the photos' own files, asked for as tiles need them. */
export function useFullSizeUrlCache() {
  const viewId = useViewId();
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
        loadBatch: (ids) => getPhotoFileUrls(ids, viewId),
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
    [urlMap, viewId],
  );
}
