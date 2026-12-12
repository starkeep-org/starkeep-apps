/**
 * The albums and their public links, as the app shell holds them.
 *
 * Albums load once and update in place after each change this page makes.
 * Membership is not here: each photo carries its albums from its labels, and
 * the photo list is the one source for which photos an album holds.
 *
 * Photos shows one link per album or photo, and the platform allows several:
 * two devices can each make one before either sees the other's (question
 * F111). So every change to a link reads the links again first and applies to
 * every link of that album or photo, as Photos on the phone does.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { longestLasting } from "@starkeep/photos-albums";
import type { Album } from "@/photos-lib/client";
import { CLOUD_BUSY } from "./cloud-busy";
import {
  changeAlbumMembers,
  createAlbum,
  createPublicLink,
  deleteAlbum,
  deletePublicLink,
  listAlbums,
  listPublicLinks,
  updateAlbum,
  updatePublicLink,
  type LinkLifetime,
  type PublicLink,
  type PublicLinksState,
} from "./albums-client";

export interface AlbumsState {
  albums: readonly Album[];
  loading: boolean;
  error: string | null;
  links: PublicLinksState | null;
  /** Ask the cloud for the links again, after a sign-in or a reconnect. */
  reloadLinks(): Promise<void>;
  /** Whether the album has a link that still opens, as the cloud has it now. */
  checkAlbumLink(albumId: string): Promise<boolean>;
  /** The album's link, if it has one. Of several, the one that stays open longest. */
  linkOf(albumId: string): PublicLink | null;
  /** The photo's own link, if it has one. Of several, the one that stays open longest. */
  photoLinkOf(photoId: string): PublicLink | null;
  /** Albums with a link that still opens. */
  linkedAlbumIds: ReadonlySet<string>;
  create(title: string): Promise<Album>;
  rename(album: Album, title: string): Promise<void>;
  setCover(album: Album, recordId: string): Promise<void>;
  remove(album: Album): Promise<void>;
  addMembers(album: Album, ids: readonly string[]): Promise<void>;
  removeMembers(album: Album, ids: readonly string[]): Promise<void>;
  createLink(album: Album, input: { title: string; lifetime: LinkLifetime }): Promise<void>;
  createPhotoLink(photoId: string, input: { title: string; lifetime: LinkLifetime }): Promise<void>;
  changeLinkLifetime(link: PublicLink, lifetime: LinkLifetime): Promise<void>;
  replaceLink(link: PublicLink): Promise<void>;
  stopLink(link: PublicLink): Promise<void>;
}

/** How long "Delete album" waits for the links before it asks its question. */
const LINK_CHECK_MS = 3_000;

/** The pauses before a read of the links that a busy cloud turned away runs again. */
const BUSY_RETRY_MS = [300, 900];

/**
 * How long a read of the links may take, its retries included. A cloud that
 * gives no answer by then counts as busy, as on the phone.
 */
const LINK_READ_MS = 20_000;

/** The links, or why there are none. Never throws. */
async function listLinks(signal: AbortSignal): Promise<PublicLinksState> {
  try {
    return await listPublicLinks(signal);
  } catch (err) {
    // `fetch` throws a TypeError when nothing answered. Anything else is an answer.
    const answered = !(err instanceof TypeError);
    return { available: false, reason: err instanceof Error ? err.message : String(err), answered };
  }
}

type LinkSource = Pick<PublicLink, "albumId" | "photoId">;

function linksTo(links: readonly PublicLink[], source: LinkSource): PublicLink[] {
  return links.filter((l) => l.albumId === source.albumId && l.photoId === source.photoId);
}

function stillOpens(link: PublicLink): boolean {
  return link.expiresAtMs === null || link.expiresAtMs > Date.now();
}

export function useAlbums(onMembership: (ids: readonly string[], albumId: string, member: boolean) => void, onForget: (albumId: string) => void): AlbumsState {
  const [albums, setAlbums] = useState<readonly Album[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [links, setLinks] = useState<PublicLinksState | null>(null);

  /** The links as the cloud last gave them, which outlive a read that fails. */
  const lastLinks = useRef<readonly PublicLink[]>([]);
  const reads = useRef(0);

  const readLinks = useCallback(async (): Promise<PublicLinksState> => {
    const mine = ++reads.current;
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(new Error(CLOUD_BUSY)), LINK_READ_MS);
    let state = await listLinks(limit.signal);
    for (const pause of BUSY_RETRY_MS) {
      if (state.available || !state.answered || limit.signal.aborted) break;
      await new Promise((resolve) => setTimeout(resolve, pause));
      state = await listLinks(limit.signal);
    }
    clearTimeout(timer);
    // A newer read answers for the page: this one may predate a change.
    if (mine === reads.current) {
      if (state.available) lastLinks.current = state.links;
      setLinks(state);
    }
    return state;
  }, []);

  const loadLinks = useCallback(async () => {
    await readLinks();
  }, [readLinks]);

  useEffect(() => {
    let cancelled = false;
    listAlbums()
      .then((list) => {
        if (!cancelled) setAlbums(list);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    // A link list that fails leaves badges off; the dialog says why on open.
    void loadLinks();
    return () => {
      cancelled = true;
    };
  }, [loadLinks]);

  const setLinkList = useCallback((update: (list: readonly PublicLink[]) => readonly PublicLink[]) => {
    // A read that started before this change must not undo it.
    reads.current += 1;
    lastLinks.current = update(lastLinks.current);
    setLinks((state) => (state?.available ? { ...state, links: update(state.links) } : state));
  }, []);

  const shownLink = useCallback(
    (source: LinkSource) => (links?.available ? longestLasting(linksTo(links.links, source)) : null),
    [links],
  );
  const linkOf = useCallback((albumId: string) => shownLink({ albumId, photoId: null }), [shownLink]);
  const photoLinkOf = useCallback((photoId: string) => shownLink({ albumId: null, photoId }), [shownLink]);

  /**
   * The links a read gave, or the last ones known when it gave none. A change
   * to another link can end during the read, and {@link readLinks} then keeps
   * the read out of `lastLinks`, so the read's own answer counts here.
   */
  function knownLinks(state: PublicLinksState): readonly PublicLink[] {
    return state.available ? state.links : lastLinks.current;
  }

  /**
   * The links to an album or photo as the cloud has them now, or the last ones
   * known when the cloud cannot be read.
   */
  async function currentLinks(source: LinkSource): Promise<PublicLink[]> {
    return linksTo(knownLinks(await readLinks()), source);
  }

  /**
   * Changes to the links of one album or photo run one after another, as on the
   * phone, so a stop or a deletion never overtakes the creation it should undo.
   */
  const running = useRef(new Map<string | null, Promise<unknown>>());
  function inTurn<T>({ albumId, photoId }: LinkSource, work: () => Promise<T>): Promise<T> {
    const key = albumId ?? photoId;
    const mine = (running.current.get(key) ?? Promise.resolve()).then(work, work);
    running.current.set(key, mine);
    return mine;
  }

  async function stopLinks(list: readonly PublicLink[]): Promise<void> {
    for (const link of list) {
      await deletePublicLink(link.id);
      setLinkList((all) => all.filter((l) => l.id !== link.id));
    }
  }

  async function changeLink(link: PublicLink, change: Parameters<typeof updatePublicLink>[1]): Promise<void> {
    const next = await updatePublicLink(link.id, change);
    setLinkList((list) => list.map((l) => (l.id === link.id ? next : l)));
  }

  async function makeLink(source: LinkSource, input: { title: string; lifetime: LinkLifetime }): Promise<void> {
    // Another device may have made one since the page read the links, and the
    // dialog shows that one after this read.
    if ((await currentLinks(source)).length > 0) return;
    const { albumId, photoId } = source;
    const link = await createPublicLink(
      albumId !== null ? { albumId, ...input } : { photoId: photoId as string, ...input },
    );
    setLinkList((list) => [...list, link]);
  }

  const linkedAlbumIds = useMemo(() => {
    return new Set(
      links?.available
        ? links.links
            .filter(stillOpens)
            .flatMap((l) => (l.albumId === null ? [] : [l.albumId]))
        : [],
    );
  }, [links]);

  return {
    albums,
    loading,
    error,
    links,
    reloadLinks: loadLinks,
    async checkAlbumLink(albumId) {
      await Promise.race([readLinks(), new Promise((resolve) => setTimeout(resolve, LINK_CHECK_MS))]);
      return linksTo(lastLinks.current, { albumId, photoId: null }).some(stillOpens);
    },
    linkOf,
    photoLinkOf,
    linkedAlbumIds,
    async create(title) {
      const album = await createAlbum(title);
      setAlbums((list) => [album, ...list]);
      return album;
    },
    async rename(album, title) {
      await updateAlbum(album.id, { title });
      setAlbums((list) => list.map((a) => (a.id === album.id ? { ...a, title } : a)));
    },
    async setCover(album, recordId) {
      await updateAlbum(album.id, { coverRecordId: recordId });
      setAlbums((list) => list.map((a) => (a.id === album.id ? { ...a, coverRecordId: recordId } : a)));
    },
    remove: (album) => inTurn({ albumId: album.id, photoId: null }, async () => {
      const state = await readLinks();
      // Nobody could stop the link of a deleted album, so the album stays while
      // the cloud cannot say whether it has one (question F110). A computer that
      // cannot reach the cloud stops the links it knows of, which fails, and
      // deletes an album it knows no link of, the gap PHOTOS-SHARE-021 records.
      if (!state.available && state.answered) throw new Error(CLOUD_BUSY);
      await stopLinks(linksTo(knownLinks(state), { albumId: album.id, photoId: null }));
      await deleteAlbum(album.id);
      setAlbums((list) => list.filter((a) => a.id !== album.id));
      onForget(album.id);
    }),
    async addMembers(album, ids) {
      await changeAlbumMembers(album.id, { add: ids });
      onMembership(ids, album.id, true);
    },
    async removeMembers(album, ids) {
      await changeAlbumMembers(album.id, { remove: ids });
      onMembership(ids, album.id, false);
    },
    createLink(album, input) {
      const source = { albumId: album.id, photoId: null };
      return inTurn(source, () => makeLink(source, input));
    },
    createPhotoLink(photoId, input) {
      const source = { albumId: null, photoId };
      return inTurn(source, () => makeLink(source, input));
    },
    changeLinkLifetime: (link, lifetime) => inTurn(link, async () => {
      for (const current of await currentLinks(link)) await changeLink(current, { lifetime });
    }),
    replaceLink: (link) => inTurn(link, async () => {
      await stopLinks((await currentLinks(link)).filter((l) => l.id !== link.id));
      await changeLink(link, { rotateLink: true });
    }),
    stopLink: (link) => inTurn(link, async () => stopLinks(await currentLinks(link))),
  };
}
