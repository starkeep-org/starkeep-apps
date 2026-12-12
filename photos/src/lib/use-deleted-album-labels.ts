import { useEffect, useRef } from "react";
import type { AppImage } from "@/photos-lib/client";
import { changeAlbumMembers } from "./albums-client";

/**
 * Take the labels of deleted albums off the photos that still carry them: a
 * deletion can stop after the album's row, and a device that was offline can
 * add a photo to an album that is gone. Each label counts toward the albums a
 * photo may join, and a late public link would follow it.
 *
 * `deletedIds` names only albums whose row says deleted, never one whose row
 * has not synced yet. One attempt per load, once `ready`: both lists are there
 * and the photos are on screen. A failure stays silent, and the next load
 * tries again.
 */
export function useDeletedAlbumLabels(
  ready: boolean,
  deletedIds: readonly string[],
  images: readonly AppImage[],
): void {
  const tried = useRef(false);
  useEffect(() => {
    if (!ready || tried.current) return;
    tried.current = true;
    for (const albumId of deletedIds) {
      const ids = images.filter((img) => img.albumIds?.includes(albumId)).map((img) => img.id);
      if (ids.length > 0) changeAlbumMembers(albumId, { remove: ids }).catch(() => {});
    }
  }, [ready, deletedIds, images]);
}
