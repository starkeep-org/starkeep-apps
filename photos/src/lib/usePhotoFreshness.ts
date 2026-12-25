import { useEffect, useRef, useCallback } from "react";
import type { AppImage } from "@/photos-lib/client";
import { AppNotAllowedError } from "./app-refusal";
import { fetchRuntimeConfig } from "./runtime-config";
import { withBasePath } from "./base-path";
import { useViewId } from "./library-view";
import {
  getLatestLibraryPolicies,
  listChanges,
  listDeletedPhotosSince,
  listPhotos,
  listPhotosSince,
  RequestFailedError,
  type PhotoChanges,
  type PhotoPage,
  type PhotoRecord,
} from "./data-server-client";
import type { RenditionPolicies } from "@/photos-lib/rendition-policy";
import { photoRecordToAppImage } from "./photoRecordToAppImage";
import { createRefreshCoalescer } from "./refresh-coalescer";

const POLL_INTERVAL_MS = 30_000;
const RESUME_FETCH_THRESHOLD_MS = 30_000;
/**
 * How many delta pages one tick will walk before giving up.
 *
 * The loop terminates on its own — each page starts after the last one, so the
 * set shrinks — but a server that reported `hasMore` without moving on would
 * spin. The cap turns that into a bounded tick and one more page next time.
 */
const MAX_DELTA_PAGES = 20;

/** Where the next check for changes starts. */
type Place =
  /** After everything that the data server's value covers. */
  | { kind: "value"; since: string }
  /** After the newest change and the newest deletion heard, on an older data server. */
  | { kind: "times"; changed: string; deleted: string }
  /** The list is here, and the data server did not say where its changes start. */
  | { kind: "unknown" };

/** The check by time from `newest`. Null when the library has no photo to start from. */
const fromTime = (newest: string | null): Place | null =>
  newest === null ? null : { kind: "times", changed: newest, deleted: newest };

/** Where the checks start after a first page. `newest` is the newest change that the page knows of. */
function startOf({ since, newestChange }: PhotoPage, newest: string | null): Place | null {
  if (since !== undefined) return { kind: "value", since };
  // The newest change of the whole library, not of this page: in a camera roll
  // that arrived newest photo first, the photos of later pages changed last, and
  // a lower start would bring them all as changes.
  if (newestChange !== undefined) return fromTime(newestChange ?? newest);
  return { kind: "unknown" };
}

const toImage = (record: PhotoRecord): AppImage => photoRecordToAppImage(record, record.metadata ?? null);

interface UsePhotoFreshnessOptions {
  /** Receives the library's first page, and where the next one starts. */
  onInitialLoad: (images: AppImage[], nextCursor: string | null) => void;
  onMerge: (images: AppImage[]) => void;
  /** Receives the ids of records deleted since the page last looked. */
  onRemove: (ids: string[]) => void;
  /**
   * Reads everything the page knows again, puts it into the page, and answers
   * the library's first page. Null when nobody wants the answer any more. Fails
   * when a request does, and the next check then reads again.
   */
  onReadAgain: () => Promise<PhotoPage | null>;
  onLoadingChange: (loading: boolean) => void;
  onError: (message: string) => void;
  /**
   * Receives the cloud's sentence when it refuses the account, in place of
   * {@link onError}, and null each time a list arrives. The polls go on, so a
   * refusal that ends is heard within one of them.
   */
  onRefusal?: (sentence: string | null) => void;
  /** Receives the server-owned policies included with each list response. */
  onPolicies?: (policies: RenditionPolicies) => void;
  /** Refreshes active pending or expiring measured decisions. */
  refreshActiveResolutions?: () => void;
  /** Runs after each check of the page's own rhythm, and before the pause to the next one. */
  afterCheck?: () => Promise<void>;
  /** Whether another library's rhythm leads this one. After its first load, it then checks only when asked. */
  led?: boolean;
}

export interface PhotoFreshnessControls {
  /**
   * Check for changes at once. Equivalent to a synthetic SSE kick — call after
   * any client-driven server mutation (uploads, thumbnail backfills) so the new
   * record shows up without waiting for the next poll tick. Safe to call from
   * cloud builds too: in the poll case it just runs one extra fetchSince now.
   */
  kick: () => void;
  /** {@link kick}, with the end of the check. Never rejects. */
  check: () => Promise<void>;
}

/**
 * Freshness strategy. Decided once at boot from runtime config:
 *   - sse: the build is paired with the local data server. Subscribe to its
 *          /events stream (through the same-origin /api/local-data proxy,
 *          which forwards the streaming response from 127.0.0.1:9820) and
 *          call fetchSince on every kick.
 *   - poll: the build talks to the cloud data server. Re-fetch every 30 s.
 * Visibility-handling (tear down on hidden, catch up on resume) applies in
 * both cases.
 */
type FreshnessStrategy =
  | { kind: "sse" }
  | { kind: "poll" };

let strategyPromise: Promise<FreshnessStrategy> | null = null;

function getFreshnessStrategy(): Promise<FreshnessStrategy> {
  if (strategyPromise) return strategyPromise;
  strategyPromise = (async () => {
    const rc = await fetchRuntimeConfig();
    return rc?.apiGatewayUrl ? { kind: "poll" } : { kind: "sse" };
  })();
  return strategyPromise;
}

export function usePhotoFreshness({
  onInitialLoad,
  onMerge,
  onRemove,
  onReadAgain,
  onLoadingChange,
  onError,
  onRefusal,
  onPolicies,
  refreshActiveResolutions,
  afterCheck,
  led = false,
}: UsePhotoFreshnessOptions): PhotoFreshnessControls {
  const viewId = useViewId();
  /** Null until a first page has arrived. */
  const placeRef = useRef<Place | null>(null);
  /** The newest change among the photos heard of, for a check by time that starts later. */
  const newestSeenRef = useRef<string | null>(null);
  /** Whether the value came with a fresh reading of the list and no check has succeeded since. */
  const readAgainRef = useRef(false);
  const hiddenAtRef = useRef<number | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const esRef = useRef<EventSource | null>(null);
  const strategyRef = useRef<FreshnessStrategy | null>(null);
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const coalescedRefreshRef = useRef<(() => Promise<void>) | null>(null);

  const reportFailure = (err: unknown, fallback: string) => {
    if (err instanceof AppNotAllowedError && onRefusal) onRefusal(err.message);
    else onError(err instanceof Error ? err.message : fallback);
  };

  /** Note the newest change among photos that arrived, and answer it. */
  const noteNewest = (images: AppImage[]): string | null => {
    for (const { updatedAt } of images) {
      if (newestSeenRef.current === null || updatedAt > newestSeenRef.current) newestSeenRef.current = updatedAt;
    }
    return newestSeenRef.current;
  };

  const heardAnswer = () => {
    onRefusal?.(null);
    const policies = getLatestLibraryPolicies();
    if (policies) onPolicies?.(policies);
  };

  const fetchAll = useCallback(async () => {
    onLoadingChange(true);
    try {
      const page = await listPhotos(undefined, viewId);
      heardAnswer();
      const images = page.records.map(toImage);
      placeRef.current = startOf(page, noteNewest(images));
      onInitialLoad(images, page.nextCursor);
    } catch (err) {
      reportFailure(err, "Failed to load photos");
    } finally {
      onLoadingChange(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Bring every change since the value, late ones included. Answers what stopped
   * it for good: a data server too old for the question, or one that cannot
   * continue from the value.
   */
  const checkByValue = async (
    place: Extract<Place, { kind: "value" }>,
  ): Promise<"too old" | "unusable value" | null> => {
    for (let page = 0; page < MAX_DELTA_PAGES; page++) {
      let answer: PhotoChanges;
      try {
        answer = await listChanges(place.since, viewId);
      } catch (err) {
        const status = err instanceof RequestFailedError ? err.status : null;
        if (status === 404) return "too old";
        if (status === 400) return "unusable value";
        throw err;
      }
      const { records, deleted, hasMore, next } = answer;
      heardAnswer();
      readAgainRef.current = false;
      const images = records.map(toImage);
      noteNewest(images);
      if (images.length > 0) onMerge(images);
      if (deleted.length > 0) onRemove(deleted);
      place.since = next;
      if (!hasMore) break;
    }
    return null;
  };

  /**
   * The check against a data server too old for {@link checkByValue}: the live
   * changes and the deletions, each from the newest one heard so far. It misses
   * a change that arrives late.
   */
  const checkByTimes = async (place: Extract<Place, { kind: "times" }>) => {
    // Drained rather than taken one page per tick.
    //
    // The route cuts the delta in `updated_at` order, so a page is a prefix
    // of the changed set and the maximum `updated_at` in it is a correct
    // watermark. What the ordering does not do on its own is deliver the
    // remainder promptly: without this loop a backlog of more than one page
    // arrives at one page per poll interval, thirty seconds apart. Each pass
    // advances the cursor first, so the next request asks for what is left.
    for (let page = 0; page < MAX_DELTA_PAGES; page++) {
      const { records, hasMore } = await listPhotosSince(place.changed);
      heardAnswer();
      if (records.length === 0) break;
      const images = records.map(toImage);
      onMerge(images);
      const newest = images.reduce((max, img) => (img.updatedAt > max ? img.updatedAt : max), place.changed);
      // A page that does not move the watermark cannot be followed: the next
      // request would carry the same bound and return the same rows.
      if (newest <= place.changed) break;
      place.changed = newest;
      if (!hasMore) break;
    }
    // The route asks for live records only, so a deletion needs its own
    // question. Its watermark is its own too, because a check can bring live
    // changes and no deletions, or the reverse.
    for (let page = 0; page < MAX_DELTA_PAGES; page++) {
      const { records, hasMore } = await listDeletedPhotosSince(place.deleted);
      if (records.length === 0) return;
      onRemove(records.map((r) => r.id));
      const newest = records.reduce((max, r) => (r.updated_at > max ? r.updated_at : max), place.deleted);
      if (newest <= place.deleted) return;
      place.deleted = newest;
      if (!hasMore) return;
    }
  };

  const fetchSince = useCallback(async () => {
    // A tile waiting on a better rung cannot be served by the cursor: the rung
    // arrives as a child record the page excludes, and it does not move the
    // parent's `updated_at`. So while anything is waiting, refresh the whole
    // page — one request per tick, and it stops as soon as nothing is waiting.
    refreshActiveResolutions?.();
    const place = placeRef.current;
    if (place === null) {
      await fetchAll();
      return;
    }
    try {
      if (place.kind === "times") {
        await checkByTimes(place);
        return;
      }
      const stopped = place.kind === "value" ? await checkByValue(place) : "unusable value";
      if (stopped === null) return;
      // Without a usable value, nothing says what the page has missed, and a
      // fresh reading of the list does. When the server refuses the value of that
      // reading too, another would not help, so the page then asks by time, as it
      // does with an older data server. A view has no question by time.
      if (viewId === null && (stopped === "too old" || readAgainRef.current)) {
        placeRef.current = fromTime(newestSeenRef.current);
        await refreshRef.current();
        return;
      }
      const page = await onReadAgain();
      if (page === null) return;
      heardAnswer();
      readAgainRef.current = page.since !== undefined;
      placeRef.current = startOf(page, noteNewest(page.records.map(toImage)));
    } catch (err) {
      reportFailure(err, "Failed to poll for updates");
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  refreshRef.current = fetchSince;
  coalescedRefreshRef.current ??= createRefreshCoalescer(() => refreshRef.current());
  const requestRefresh = useCallback(
    () => coalescedRefreshRef.current!(),
    [],
  );

  const afterCheckRef = useRef(afterCheck);
  afterCheckRef.current = afterCheck;
  const checkInRhythm = useCallback(async () => {
    await requestRefresh();
    await afterCheckRef.current?.();
  }, [requestRefresh]);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const scheduleNextPoll = useCallback(() => {
    stopPolling();
    pollTimerRef.current = setTimeout(async () => {
      await checkInRhythm();
      scheduleNextPoll();
    }, POLL_INTERVAL_MS);
  }, [checkInRhythm, stopPolling]);

  const disconnectSSE = useCallback(() => {
    esRef.current?.close();
    esRef.current = null;
  }, []);

  const connectSSE = useCallback(() => {
    disconnectSSE();
    const es = new EventSource(withBasePath("/api/local-data/events"));
    esRef.current = es;
    es.onmessage = () => { void requestRefresh(); };
    es.onerror = () => { console.warn("[usePhotoFreshness] SSE error, reconnecting..."); };
  }, [disconnectSSE, requestRefresh]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      const strategy = strategyRef.current;
      if (!strategy) return;
      if (document.hidden) {
        hiddenAtRef.current = Date.now();
        if (strategy.kind === "poll") {
          stopPolling();
        } else {
          disconnectSSE();
        }
      } else {
        const hiddenDuration = hiddenAtRef.current != null ? Date.now() - hiddenAtRef.current : Infinity;
        hiddenAtRef.current = null;
        if (strategy.kind === "poll") {
          if (hiddenDuration > RESUME_FETCH_THRESHOLD_MS) void checkInRhythm();
          scheduleNextPoll();
        } else {
          connectSSE();
          if (hiddenDuration > RESUME_FETCH_THRESHOLD_MS) void requestRefresh();
        }
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [stopPolling, disconnectSSE, scheduleNextPoll, connectSSE, requestRefresh, checkInRhythm]);

  useEffect(() => {
    placeRef.current = null;
    let cancelled = false;

    if (led) {
      void requestRefresh();
      return;
    }

    void (async () => {
      // Start the list immediately and resolve the strategy alongside it. A
      // check that an upload asks for meanwhile follows the first load, because
      // two at once can hear an older answer last.
      //
      // The strategy only decides what to subscribe to *after* the first load
      // — SSE or a poll timer — and the first load does not need it. Awaiting it
      // first would put a runtime-config round trip in front of every page load.
      // In the cloud that request is a dynamic route on the same Lambda as
      // everything else, so a cold one would hold the grid on its empty state for
      // seconds before the library call.
      const [strategy] = await Promise.all([getFreshnessStrategy(), requestRefresh()]);
      if (cancelled) return;
      strategyRef.current = strategy;
      if (strategy.kind === "sse") {
        connectSSE();
      } else {
        scheduleNextPoll();
      }
    })();

    return () => {
      cancelled = true;
      stopPolling();
      disconnectSSE();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { kick: () => { void requestRefresh(); }, check: requestRefresh };
}
