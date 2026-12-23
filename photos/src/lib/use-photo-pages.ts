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
  /** How many fresh readings have begun. */
  const freshReadings = useRef(0);
  /** The changes, and the answers of other reads, since the oldest read under way began. */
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
      const asOf = freshReadings.current;
      reading.current += 1;
      try {
        const answer = await ask();
        if (unmounted.current) return null;
        // It can hold a photo whose deletion only the fresh reading knows of.
        if (asOf !== freshReadings.current) throw new Error("the answer is older than a fresh reading");
        const action = toAction(answer);
        // A fresh list goes below what landed meanwhile, and never on top of a later answer.
        const put = action?.type === "REPLACE_IMAGES" ? dispatch : change;
        if (action) for (const each of [action, ...changes.current.slice(from)]) put(each);
        return { answer };
      } finally {
        reading.current -= 1;
        if (reading.current === 0) changes.current = [];
      }
    },
    [change, dispatch],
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
          if (unmounted.current || !wanted()) return null;
          try {
            return await readOnce(ask, toAction);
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
  /** The page last asked for. It stays set once loaded, so no page loads twice. */
  const asked = useRef<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadMore = useCallback(() => {
    const cursor = next.current;
    if (cursor === null || asked.current === cursor) return;
    asked.current = cursor;
    setLoadingMore(true);
    void read(
      () => listPhotos(cursor),
      (page) => ({ type: "ADD_PAGE", images: page.records.map(toImage), nextCursor: page.nextCursor }),
    ).then((page) => {
      if (unmounted.current) return;
      if (page === null) asked.current = null;
      setLoadingMore(false);
    });
  }, [read]);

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
          () => listAlbumPhotos(from),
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
  }, [albumsShown, loaded, refused, albumPhotosKnown, read]);

  // A photo that the address names and the page does not know: one that has not
  // loaded yet, one deleted on another device while it was open, or an unknown
  // id. Before the first page has loaded, the address waits.
  const openPhotoKnown = useMemo(
    () => openPhotoId === null || images.some((img) => img.id === openPhotoId && img.parentId === null),
    [images, openPhotoId],
  );
  const known = useRef({ pageEnd, openPhotoId, albumPhotosRead });
  known.current = { pageEnd, openPhotoId, albumPhotosRead };
  const readAgain = useCallback(async () => {
    freshReadings.current += 1;
    const result = await readOnce(
      async () => {
        const first = await listPhotos();
        const pages = first.records.map(toImage);
        // Without a place to start from, the next check reads again. The rest waits for it.
        if (first.since === undefined && first.newestChange === undefined) {
          return { first, news: { type: "UPSERT_IMAGES", images: pages } as const };
        }
        let nextCursor = first.nextCursor;
        // Up to the end of now, so that a page that loads meanwhile is read again too.
        const short = () => {
          const { pageEnd: end } = known.current;
          return end !== null && !pages.some((img) => compareCaptureOrder(img, end) >= 0);
        };
        while (nextCursor !== null && short()) {
          const page = await listPhotos(nextCursor);
          pages.push(...page.records.map(toImage));
          nextCursor = page.nextCursor;
        }
        const others: AppImage[] = [];
        const open = known.current.openPhotoId;
        if (open !== null && !pages.some((img) => img.id === open)) {
          const record = await findPhoto(open);
          if (isOriginal(record)) others.push(toImage(record));
        }
        const albums = known.current.albumPhotosRead || readingAlbums.current;
        for (let cursor: string | null | undefined = albums ? undefined : null; cursor !== null; ) {
          const page = await listAlbumPhotos(cursor);
          others.push(...page.records.map(toImage));
          cursor = page.nextCursor;
        }
        return { first, news: { type: "REPLACE_IMAGES", pages, others, nextCursor } as const };
      },
      ({ news }) => news,
    );
    return result && result.answer.first;
  }, [readOnce]);

  const [found, setFound] = useState(0);
  useEffect(() => {
    if (openPhotoId === null || openPhotoKnown || !loaded || refused) return;
    if (complete) {
      onMissing();
      return;
    }
    let wanted = true;
    void read(
      () => findPhoto(openPhotoId),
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
  }, [openPhotoId, openPhotoKnown, loaded, complete, refused, found, read, onMissing]);

  return { change, loadMore, loadingMore, readAgain, albumPhotosKnown, error: failing > 0 ? CANNOT_LOAD : null };
}
