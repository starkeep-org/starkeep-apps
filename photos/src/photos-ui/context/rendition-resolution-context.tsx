import React, { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import type { MediaPolicyKind, RenditionPolicies } from "@/photos-lib/rendition-policy";
import { RenditionResolutionCache, resolutionKey, sendTo } from "@/lib/rendition-resolution-client";
import { useViewId } from "@/lib/library-view";
import { setDerivationCompletedHandler } from "@/lib/on-demand-derivation";

const fallbackCache = new RenditionResolutionCache(null);
const ResolutionContext = createContext<RenditionResolutionCache>(fallbackCache);

export function RenditionResolutionProvider({
  policies,
  children,
}: {
  policies: RenditionPolicies | null;
  children: React.ReactNode;
}) {
  const viewId = useViewId();
  const cache = useMemo(() => new RenditionResolutionCache(policies, sendTo(viewId)), []);
  useEffect(() => cache.setPolicies(policies), [cache, policies]);
  // Photos makes sizes for the own library alone, so a view never listens.
  useEffect(() => {
    if (viewId !== null) return;
    setDerivationCompletedHandler(() => cache.refreshPending());
    return () => setDerivationCompletedHandler(null);
  }, [cache, viewId]);
  // A hidden tab shows nothing, so the cache stops asking until it shows again.
  useEffect(() => {
    const update = () => cache.setHidden(document.visibilityState === "hidden");
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, [cache]);
  useEffect(() => () => cache.dispose(), [cache]);
  return <ResolutionContext.Provider value={cache}>{children}</ResolutionContext.Provider>;
}

/** Hands a subtree the sizes of another library, which a {@link RenditionResolutionProvider} elsewhere keeps. */
export const ResolutionCacheProvider = ResolutionContext.Provider;

export function useRenditionResolutionCache(): RenditionResolutionCache {
  return useContext(ResolutionContext);
}

export function useRenditionPolicy(kind: MediaPolicyKind) {
  const cache = useRenditionResolutionCache();
  return useSyncExternalStore(cache.subscribePolicy, () => cache.getPolicy(kind), () => cache.getPolicy(kind));
}

export function useMeasuredResolution(
  recordId: string,
  kind: MediaPolicyKind,
  requiredLongEdge: number | null,
  canonicalTargetLongEdge: number | null,
  { immediate = false }: { immediate?: boolean } = {},
) {
  const cache = useRenditionResolutionCache();
  const policy = cache.getPolicy(kind);
  const key = policy && canonicalTargetLongEdge
    ? resolutionKey(recordId, policy.version, canonicalTargetLongEdge)
    : null;
  useEffect(() => {
    if (requiredLongEdge && canonicalTargetLongEdge) {
      cache.request(recordId, kind, requiredLongEdge, canonicalTargetLongEdge, { immediate });
    }
  }, [cache, canonicalTargetLongEdge, kind, recordId, requiredLongEdge, immediate]);
  return useSyncExternalStore(
    (listener) => cache.subscribe(key, listener),
    () => cache.get(key),
    () => cache.get(key),
  );
}

/** What the renditions answers so far say about a record's files. */
export function useRecordFileState(recordId: string) {
  const cache = useRenditionResolutionCache();
  return useSyncExternalStore(
    (listener) => cache.subscribeFileState(recordId, listener),
    () => cache.fileState(recordId),
    () => cache.fileState(recordId),
  );
}

/** The records whose latest renditions answer found no file this surface can show. */
export function useRecordsWithoutFile(): ReadonlySet<string> {
  const cache = useRenditionResolutionCache();
  return useSyncExternalStore(
    cache.subscribeRecordsWithoutFile,
    () => cache.recordsWithoutFile(),
    () => cache.recordsWithoutFile(),
  );
}
