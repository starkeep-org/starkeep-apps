/**
 * The phone's albums, as the screens read and change them.
 *
 * The rules live in `photos/albums.ts`. This hook keeps the list current: it
 * reads it again after every change made here, and whenever the library
 * reloads, which is when a sync has brought another device's changes.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { ToastAndroid } from "react-native";
import type { DataRecord } from "@starkeep/protocol-primitives";
import type { LibraryItem } from "../library";
import { ALBUMS_PER_PHOTO_MAX, type AlbumStore, type AlbumSummary } from "../photos/albums";
import { addedText, atCapText } from "./album-text";
import type { LibraryState, NodeState } from "./use-library";

/** An album with its cover as the grid would paint it. */
export interface AlbumCard {
  readonly album: AlbumSummary;
  /** The cover's tile, or null for an empty album or one whose cover is not resolved yet. */
  readonly cover: LibraryItem | null;
}

export interface AlbumsState {
  /** Every album, most recently changed first. Empty until the first read. */
  readonly cards: readonly AlbumCard[];
  readonly loaded: boolean;
  /** The album store, or null before the node is ready. */
  readonly store: AlbumStore | null;
  reload(): Promise<void>;
  /**
   * Add records to an album and say what happened: "Added 3 photos to Trip",
   * or why a photo stayed out. Resolves how many records are now in it.
   */
  addAndTell(albumId: string, title: string, recordIds: readonly string[]): Promise<number>;
}

/** Say something briefly, over whatever is on screen. */
export function tell(text: string): void {
  ToastAndroid.show(text, ToastAndroid.LONG);
}

export function useAlbums(node: NodeState, library: Pick<LibraryState, "items" | "resolveItems">): AlbumsState {
  const store = node.status === "ready" ? node.node.albums : null;
  const [cards, setCards] = useState<readonly AlbumCard[]>([]);
  const [loaded, setLoaded] = useState(false);
  const { resolveItems } = library;
  /** Bumped by each read, so a slow read never replaces a newer one. */
  const generation = useRef(0);

  const reload = useCallback(async () => {
    if (!store) return;
    const mine = ++generation.current;
    const albums = (await store.list()).sort(
      (a, b) => b.lastModifiedMs - a.lastModifiedMs || a.title.localeCompare(b.title),
    );
    const covers = albums.map((a) => a.cover).filter((c): c is DataRecord => c !== null);
    const resolved = await resolveItems(covers);
    const byId = new Map(resolved.map((item) => [item.record.id, item]));
    if (mine !== generation.current) return;
    setCards(albums.map((album) => ({ album, cover: album.cover ? (byId.get(album.cover.id) ?? null) : null })));
    setLoaded(true);
  }, [store, resolveItems]);

  // Again whenever the library reloads: a sync may have changed an album.
  useEffect(() => {
    void reload();
  }, [reload, library.items]);

  const addAndTell = useCallback(
    async (albumId: string, title: string, recordIds: readonly string[]) => {
      if (!store) return 0;
      const outcome = await store.add(albumId, recordIds);
      if (outcome.atCap.length > 0) {
        tell(atCapText(outcome.atCap.map((r) => r.originalFilename ?? "This photo"), ALBUMS_PER_PHOTO_MAX));
      } else {
        tell(addedText(outcome.inAlbum.length, title));
      }
      await reload();
      return outcome.inAlbum.length;
    },
    [store, reload],
  );

  return { cards, loaded, store, reload, addAndTell };
}
