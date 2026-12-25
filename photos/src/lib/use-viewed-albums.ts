/**
 * The albums of another member's library, and their photos.
 *
 * A change of an album does not count as a change of its photos, so the check
 * for changes never brings one. Both are therefore read anew each time the
 * member opens the albums, and the answer of the time before goes.
 */
import { useCallback, useEffect, useState } from "react";
import { compareCaptureOrder, type Album, type AppImage } from "@/photos-lib/client";
import { AppNotAllowedError } from "./app-refusal";
import type { AlbumList } from "./albums-client";
import { listAlbumPhotos, requestLibrary } from "./data-server-client";
import { photoRecordToAppImage } from "./photoRecordToAppImage";

const RETRY_FIRST_MS = 500;
const RETRY_LONGEST_MS = 30_000;

interface ViewedAlbums {
  readonly albums: readonly Album[];
  /** The photos of every album, in the library's order. */
  readonly photos: AppImage[];
}

const NONE: ViewedAlbums = { albums: [], photos: [] };

async function readAlbums(viewId: string): Promise<ViewedAlbums> {
  const { albums } = await requestLibrary<AlbumList>(viewId, "/api/albums");
  // A photo comes once per album, with all of its albums each time.
  const photos = new Map<string, AppImage>();
  let cursor: string | undefined;
  do {
    const page = await listAlbumPhotos(cursor, viewId);
    for (const record of page.records) photos.set(record.id, photoRecordToAppImage(record, record.metadata ?? null));
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return { albums, photos: [...photos.values()].sort(compareCaptureOrder) };
}

export function useViewedAlbums(viewId: string, open: boolean, onRefusal: (sentence: string) => void) {
  const [state, setState] = useState<ViewedAlbums | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let wanted = true;
    setState(null);
    setFailed(false);
    void (async () => {
      for (let pause = RETRY_FIRST_MS; wanted; pause = Math.min(pause * 2, RETRY_LONGEST_MS)) {
        try {
          const answer = await readAlbums(viewId);
          if (!wanted) return;
          setState(answer);
          setFailed(false);
          return;
        } catch (err) {
          if (!wanted) return;
          if (err instanceof AppNotAllowedError) return onRefusal(err.message);
          setFailed(true);
        }
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    })();
    return () => {
      wanted = false;
    };
  }, [viewId, open, onRefusal]);

  /** Drop photos that their owner deleted. */
  const forget = useCallback((ids: readonly string[]) => {
    const gone = new Set(ids);
    setState((now) => now && { ...now, photos: now.photos.filter((p) => !gone.has(p.id)) });
  }, []);

  return { ...(state ?? NONE), loading: state === null, failed, forget };
}
