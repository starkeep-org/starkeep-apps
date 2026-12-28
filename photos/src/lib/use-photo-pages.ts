/**
 * The photos that the page asks for beyond the first page of the library: the
 * next page, every album's photos, and the one photo that the address names.
 *
 * The library can be longer than what has loaded, so nothing here or in the
 * shell may take a photo it does not know for one that does not exist.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { compareCaptureOrder, type AppImage } from "@/photos-lib/client";
import { usePhotoContext, type PhotoAction } from "@/photos-ui/context/photo-context";
import { AppNotAllowedError } from "./app-refusal";
import { findPhoto, listAlbumPhotos, listPhotos, type PhotoPage, type PhotoRecord } from "./data-server-client";
import { useViewId } from "./library-view";
import { photoRecordToAppImage } from "./photoRecordToAppImage";

/** The pause before a read that failed runs again. It doubles up to the longest. */
const RETRY_FIRST_MS = 500;
const RETRY_LONGEST_MS = 30_000;
/** A busy cloud turns single requests away, so the page speaks up only at this failure in a row. */
const SAY_SO_AFTER = 3;
const CANNOT_LOAD = "Photos could not load more photos. Trying again…";

const toImage = (record: PhotoRecord) => photoRecordToAppImage(record, record.metadata ?? null);
const isOriginal = (record: PhotoRecord | null): record is PhotoRecord =>
  record !== null && record.parent_id === null;

export interface PhotoPages {
  /**
   * Change the photo list. Everything the page learns or does goes through here
   * and not straight to the reducer: an answer still on its way can predate it,
   * and the change then applies again on top of that answer.
   */
  change: (action: PhotoAction) => void;
  /** Load the page after the last one. Does nothing while one loads, or after the last. */
  loadMore: () => void;
  loadingMore: boolean;
  /**
   * Read everything the page knows again, and swap it in at once, so that the
   * grid stays where it is. Answers the first page, or null when Photos has
   * closed meanwhile. A failure ends the reading, so that a failing cloud hears
   * no more than the checks for changes, which read again.
   */
  readAgain: () => Promise<PhotoPage | null>;
  /** Whether the page knows every photo that is in an album. */
  albumPhotosKnown: boolean;
  /** What to tell the member while a read keeps failing. */
  error: string | null;
}

export function usePhotoPages({
  albumsShown,
  openPhotoId,
  refused,
  onRefusal,
  onMissing,
}: {
  /** Whether the member looks at the albums or at one of them. */
  albumsShown: boolean;
  /** The photo that the address names. */
  openPhotoId: string | null;
  /** Whether the cloud refuses this account. Every read waits until it no longer does. */
  refused: boolean;
  onRefusal: (sentence: string) => void;
  /** The library does not hold the open photo. */
  onMissing: () => void;
}): PhotoPages {
  const { state, dispatch } = usePhotoContext();
  const viewId = useViewId();
  const { loaded, nextCursor, images, pageEnd } = state;
  const complete = loaded && nextCursor === null;

  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);

  const reading = useRef(0);
  /**
   * The end of the latest fresh reading of the list. It runs alone: the other
   * reads wait for it. Only it knows of some deletions, and an answer from
   * before its end can still hold such a photo.
   */
  const fresh = useRef<Promise<unknown>>(undefined);
  /** The changes since the oldest read under way began. */
  const changes = useRef<PhotoAction[]>([]);
  const change = useCallback(
    (action: PhotoAction) => {
      if (reading.current > 0) changes.current.push(action);
      dispatch(action);
    },
    [dispatch],
  );

  /** How many reads have failed often enough to say so. */
  const [failing, setFailing] = useState(0);

  /** Ask once, and put the answer into the photo list. Null when Photos has closed meanwhile. */
  const readOnce = useCallback(
    async <T,>(
      ask: () => Promise<T>,
      toAction: (answer: T) => PhotoAction | null,
    ): Promise<{ answer: T } | null> => {
      const from = changes.current.length;
      reading.current += 1;
      try {
        const answer = await ask();
        if (unmounted.current) return null;
        const action = toAction(answer);
        if (action) for (const each of [action, ...changes.current.slice(from)]) dispatch(each);
        return { answer };
      } finally {
        reading.current -= 1;
        if (reading.current === 0) changes.current = [];
      }
    },
    [dispatch],
  );

  /**
   * {@link readOnce} until the server answers. Null also when the cloud refuses
   * the account or nobody wants the answer any more.
   */
  const read = useCallback(
    async <T,>(
      ask: () => Promise<T>,
      toAction: (answer: T) => PhotoAction | null,
      wanted: () => boolean = () => true,
    ): Promise<{ answer: T } | null> => {
      let failures = 0;
      try {
        for (let pause = RETRY_FIRST_MS; ; pause = Math.min(pause * 2, RETRY_LONGEST_MS)) {
          const list = fresh.current;
          await list;
          if (unmounted.current || !wanted()) return null;
          try {
            const result = await readOnce(ask, (answer) => (list === fresh.current ? toAction(answer) : null));
            if (list === fresh.current) return result;
            // A fresh reading began meanwhile, so ask again after it.
            continue;
          } catch (err) {
            if (err instanceof AppNotAllowedError) {
              onRefusal(err.message);
              return null;
            }
            failures += 1;
            if (failures === SAY_SO_AFTER) setFailing((n) => n + 1);
          }
          await new Promise((resolve) => setTimeout(resolve, pause));
        }
      } finally {
        if (failures >= SAY_SO_AFTER) setFailing((n) => n - 1);
      }
    },
    [readOnce, onRefusal],
  );

  const next = useRef(nextCursor);
  next.current = nextCursor;
  /** `loadingMore`, known before the next render. */
  const loading = useRef(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadMore = useCallback(() => {
    const cursor = next.current;
    if (cursor === null || loading.current) return;
    loading.current = true;
    setLoadingMore(true);
    void read(
      () => listPhotos(cursor, viewId),
      (page) => ({ type: "ADD_PAGE", images: page.records.map(toImage), nextCursor: page.nextCursor }),
    ).then(() => {
      if (unmounted.current) return;
      loading.current = false;
      setLoadingMore(false);
    });
  }, [read, viewId]);

  // The albums' photos lie anywhere in the library, so they load on their own
  // the first time the member looks at the albums. A library that has loaded to
  // its end already holds them.
  const [albumPhotosRead, setAlbumPhotosRead] = useState(false);
  const readingAlbums = useRef(false);
  const albumPhotosKnown = complete || albumPhotosRead;
  useEffect(() => {
    if (!albumsShown || !loaded || refused || albumPhotosKnown || readingAlbums.current) return;
    readingAlbums.current = true;
    void (async () => {
      let cursor: string | undefined;
      do {
        const from = cursor;
        const page = await read(
          () => listAlbumPhotos(from, viewId),
          ({ records }) => ({ type: "UPSERT_IMAGES", images: records.map(toImage) }),
        );
        if (page === null) {
          readingAlbums.current = false;
          return;
        }
        cursor = page.answer.nextCursor ?? undefined;
      } while (cursor !== undefined);
      setAlbumPhotosRead(true);
    })();
  }, [albumsShown, loaded, refused, albumPhotosKnown, read, viewId]);

  // A photo that the address names and the page does not know: one that has not
  // loaded yet, one deleted on another device while it was open, or an unknown
  // id. Before the first page has loaded, the address waits.
  const openPhotoKnown = useMemo(
    () => openPhotoId === null || images.some((img) => img.id === openPhotoId && img.parentId === null),
    [images, openPhotoId],
  );
  const known = useRef({ pageEnd, openPhotoId });
  known.current = { pageEnd, openPhotoId };
  const readAgain = useCallback(async () => {
    const reading = readOnce(
      async () => {
        const first = await listPhotos(undefined, viewId);
        const pages = first.records.map(toImage);
        // Without a place to start from, the next check reads again. The rest waits for it.
        if (first.since === undefined && first.newestChange === undefined) {
          return { first, news: { type: "UPSERT_IMAGES", images: pages } as const };
        }
        let nextCursor = first.nextCursor;
        const { pageEnd: end, openPhotoId: open } = known.current;
        const short = () => end !== null && !pages.some((img) => compareCaptureOrder(img, end) >= 0);
        while (nextCursor !== null && short()) {
          const page = await listPhotos(nextCursor, viewId);
          pages.push(...page.records.map(toImage));
          nextCursor = page.nextCursor;
        }
        const others: AppImage[] = [];
        if (open !== null && !pages.some((img) => img.id === open)) {
          const record = await findPhoto(open, viewId);
          if (isOriginal(record)) others.push(toImage(record));
        }
        for (let cursor: string | null | undefined = readingAlbums.current ? undefined : null; cursor !== null; ) {
          const page = await listAlbumPhotos(cursor, viewId);
          others.push(...page.records.map(toImage));
          cursor = page.nextCursor;
        }
        return { first, news: { type: "REPLACE_IMAGES", pages, others, nextCursor } as const };
      },
      ({ news }) => news,
    );
    fresh.current = reading.catch(() => {});
    const result = await reading;
    return result && result.answer.first;
  }, [readOnce, viewId]);

  const [found, setFound] = useState(0);
  useEffect(() => {
    if (openPhotoId === null || openPhotoKnown || !loaded || refused) return;
    if (complete) {
      onMissing();
      return;
    }
    let wanted = true;
    void read(
      () => findPhoto(openPhotoId, viewId),
      (record) => (isOriginal(record) ? { type: "UPSERT_IMAGES", images: [toImage(record)] } : null),
      () => wanted,
    ).then((result) => {
      if (!wanted || result === null) return;
      if (!isOriginal(result.answer)) onMissing();
      // Look again if the photo was deleted while the answer was on its way.
      else setFound((n) => n + 1);
    });
    return () => {
      wanted = false;
    };
  }, [openPhotoId, openPhotoKnown, loaded, complete, refused, found, read, onMissing, viewId]);

  return { change, loadMore, loadingMore, readAgain, albumPhotosKnown, error: failing > 0 ? CANNOT_LOAD : null };
}
