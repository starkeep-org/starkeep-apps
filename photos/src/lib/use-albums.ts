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
import { longestLasting, type AlbumDeletion } from "@starkeep/photos-albums";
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
import { checkLinkPictures, pictureForNewLink, picturesAreCurrent } from "./link-pictures";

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
  /**
   * Stop the album's links and delete it. When a link may stay live, the album
   * stays and the caller asks the member. `anyway` is the member's yes: it
   * deletes the album first and then tries its links again, whatever comes of it.
   */
  remove(album: Album, options?: { anyway: boolean }): Promise<Exclude<AlbumDeletion, "running">>;
  addMembers(album: Album, ids: readonly string[]): Promise<void>;
  removeMembers(album: Album, ids: readonly string[]): Promise<void>;
  createLink(album: Album, input: { title: string; lifetime: LinkLifetime }): Promise<void>;
  createPhotoLink(photoId: string, input: { title: string; lifetime: LinkLifetime }): Promise<void>;
  changeLinkLifetime(link: PublicLink, lifetime: LinkLifetime): Promise<void>;
  replaceLink(link: PublicLink): Promise<void>;
  stopLink(link: PublicLink): Promise<void>;
  /** The member deleted a photo, which a link may show. */
  photoDeleted(id: string): void;
}

/** How long "Delete album" waits for the links before it asks its question. */
const LINK_CHECK_MS = 3_000;

/** The pauses before a request about links that a busy cloud turned away runs again. */
const BUSY_RETRY_MS = [300, 900];

/**
 * How long a read of the links may take, its retries included, and how long
 * "Delete album" tries to stop them. A cloud that gives no answer by then
 * counts as busy, as on the phone.
 */
const LINK_READ_MS = 20_000;

/** How long the member makes no further change before Photos checks the pictures of links. A burst of changes gets one check. */
const CHANGES_END_MS = 500;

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

/** One change that this page made to the albums. Applying it twice changes nothing more. */
type AlbumsChange = (list: readonly Album[]) => readonly Album[];

type LinkSource = Pick<PublicLink, "albumId" | "photoId">;

function linksTo(links: readonly PublicLink[], source: LinkSource): PublicLink[] {
  return links.filter((l) => l.albumId === source.albumId && l.photoId === source.photoId);
}

function stillOpens(link: PublicLink): boolean {
  return link.expiresAtMs === null || link.expiresAtMs > Date.now();
}

/** Whether `work` ends within `ms`, well or not. */
function settlesWithin(ms: number, work: Promise<unknown> = Promise.resolve()): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    const done = () => {
      clearTimeout(timer);
      resolve(true);
    };
    work.then(done, done);
  });
}

/** `refused` says that the cloud refuses this account. The albums load again once it no longer does. */
export function useAlbums(onMembership: (ids: readonly string[], albumId: string, member: boolean) => void, onForget: (albumId: string) => void, refused = false): AlbumsState {
  const [albums, setAlbums] = useState<readonly Album[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [links, setLinks] = useState<PublicLinksState | null>(null);

  /** This page's changes, which apply again to a list that arrives later: it can predate them. */
  const changes = useRef<AlbumsChange[]>([]);
  function changeAlbums(change: AlbumsChange): void {
    changes.current.push(change);
    setAlbums(change);
  }

  const reads = useRef(0);
  /** The newest read that the page answers by. */
  const shown = useRef(0);
  /**
   * The links by the newest read that succeeded, and each link this page made
   * since. They outlive a read that fails, so "Delete album" still knows them
   * on a computer that lost the cloud.
   */
  const known = useRef<{ readonly at: number; readonly links: readonly PublicLink[] }>({ at: 0, links: [] });

  /** `quiet` is for a read that the member did not ask for: when it fails, the page keeps the links it shows. */
  const readLinks = useCallback(async ({ quiet } = { quiet: false }): Promise<PublicLinksState> => {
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
    if (state.available && mine > known.current.at) known.current = { at: mine, links: state.links };
    // Once a newer read has answered, it counts: this one may predate a change.
    if (mine > shown.current && (state.available || !quiet)) {
      shown.current = mine;
      setLinks(state);
    }
    return state;
  }, []);

  const loadLinks = useCallback(async () => {
    await readLinks();
  }, [readLinks]);

  useEffect(() => {
    if (refused) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    listAlbums()
      .then((list) => {
        if (!cancelled) setAlbums(changes.current.reduce<readonly Album[]>((albums, change) => change(albums), list.albums));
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
      // The next load begins after these changes, so its list holds them.
      changes.current = [];
    };
  }, [loadLinks, refused]);

  const shownLink = useCallback(
    (source: LinkSource) => (links?.available ? longestLasting(linksTo(links.links, source)) : null),
    [links],
  );
  const linkOf = useCallback((albumId: string) => shownLink({ albumId, photoId: null }), [shownLink]);
  const photoLinkOf = useCallback((photoId: string) => shownLink({ albumId: null, photoId }), [shownLink]);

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
    for (const link of list) await deletePublicLink(link.id);
  }

  /**
   * One change to the links of an album or photo, between two reads of them, as
   * on the phone. The change fails when the first read does: a change by an
   * older list would miss a link and still count as done. The second read runs
   * after a failure too, because the cloud can make a change and lose the
   * answer, and the page would then deny a link that visitors can open.
   */
  function changeLinks(source: LinkSource, change: (links: PublicLink[]) => Promise<unknown>): Promise<void> {
    return inTurn(source, async () => {
      const state = await readLinks();
      if (!state.available) throw new Error(state.reason);
      try {
        await change(linksTo(state.links, source));
      } finally {
        await readLinks();
      }
    });
  }

  /** Albums this page deleted. A new or replaced link asked for during the deletion waits its turn, and comes too late. */
  const gone = useRef(new Set<string | null>());

  /**
   * The work on the pictures of links, one piece after another. Two pieces at
   * once would read the same picture, and the cloud would refuse the later one.
   */
  const pictures = useRef<Promise<void>>(Promise.resolve());
  const workOnPictures = useCallback((work: () => Promise<void>): void => {
    pictures.current = pictures.current.then(work);
  }, []);

  /** The links of a member who may publish, or none. Null when the cloud gives no list. */
  const publishedLinks = useCallback(async (): Promise<readonly PublicLink[] | null> => {
    const state = await readLinks({ quiet: true });
    if (!state.available) return null;
    return state.mayPublish ? state.links : [];
  }, [readLinks]);

  /** Which links the changes since the last check concern. */
  const changed = useRef<Array<(link: PublicLink) => boolean>>([]);
  const changesEnd = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(changesEnd.current), []);

  /**
   * After any change by the member that can alter what a link shows. The change
   * itself never waits for this, and never fails with it.
   */
  function checkPictures(concerned: (link: PublicLink) => boolean): void {
    changed.current.push(concerned);
    clearTimeout(changesEnd.current);
    changesEnd.current = setTimeout(() => {
      workOnPictures(async () => {
        const since = changed.current.splice(0);
        if (since.length === 0) return;
        // A link that is still on its way can carry the photo from before the change.
        await Promise.allSettled(running.current.values());
        await checkLinkPictures(async () => (await publishedLinks())?.filter((link) => since.some((of) => of(link))) ?? null);
      });
    }, CHANGES_END_MS);
  }
  const checkPicturesOf = (source: LinkSource) => checkPictures((link) => linksTo([link], source).length > 0);

  /** A change to an album or its photos. One that fails can still have reached the data server. */
  async function changeAlbum(albumId: string, change: () => Promise<unknown>): Promise<void> {
    try {
      await change();
    } finally {
      checkPicturesOf({ albumId, photoId: null });
    }
  }

  // Once for each opening of Photos: links from before Photos sent pictures, and
  // links whose photo changed while no Photos was open.
  const checked = useRef(false);
  useEffect(() => {
    if (checked.current || loading || error !== null || !links?.available || !links.mayPublish) return;
    checked.current = true;
    workOnPictures(async () => {
      if (!(await picturesAreCurrent(links.links, albums))) await checkLinkPictures(publishedLinks);
    });
  }, [loading, error, links, albums, publishedLinks, workOnPictures]);

  /** Albums and photos whose last "Create link" failed. The next one goes without a picture, so that a slow connection never stops a link. */
  const failed = useRef(new Set<string | null>());

  async function makeLink(source: LinkSource, input: { title: string; lifetime: LinkLifetime }): Promise<void> {
    const { albumId, photoId } = source;
    const key = albumId ?? photoId;
    const picture = failed.current.has(key) ? null : pictureForNewLink(source);
    let made: Awaited<ReturnType<typeof createPublicLink>> | undefined;
    const creation = changeLinks(source, async (links) => {
      // Another device may have made one since the page read the links.
      if (links.length > 0 || gone.current.has(albumId)) return;
      const preview = (await picture) ?? undefined;
      failed.current.add(key);
      made = await createPublicLink(
        albumId !== null ? { albumId, ...input, preview } : { photoId: photoId as string, ...input, preview },
      );
      failed.current.delete(key);
      // The read that follows can fail. Reads that started earlier miss this link.
      known.current = { at: reads.current, links: [...known.current.links, made.link] };
    });
    try {
      await creation;
    } finally {
      if (made?.previewError !== undefined) {
        console.warn(`[link-pictures] the cloud refused the picture: ${made.previewError}`);
      } else if (!made?.link.preview) checkPicturesOf(source);
    }
  }

  /**
   * Stop every link of an album before its deletion. False when one may stay
   * live: the cloud gave no list, or Photos could not stop a link that still
   * opens. The first link that fails ends the try, so a member who then keeps
   * the album keeps the links after it too.
   *
   * A computer that cannot reach the cloud knows only the links it read or made
   * before. It deletes an album it knows no link of, the gap PHOTOS-SHARE-021
   * records.
   */
  async function stopBeforeDeletion(source: LinkSource): Promise<boolean> {
    const state = await readLinks();
    if (!state.available && state.answered) return false;
    // The read's own answer: `known` skips a read that ran while the page made another link.
    const left = linksTo(state.available ? state.links : known.current.links, source);
    if (left.length === 0) return true;
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(new Error(CLOUD_BUSY)), LINK_READ_MS);
    try {
      for (; left.length > 0; left.shift()) await stopWithRetries(left[0]!, limit.signal);
      return true;
    } catch {
      return !left.some(stillOpens);
    } finally {
      clearTimeout(timer);
      void readLinks();
    }
  }

  /** A stop that landed and lost its answer counts as done on the next try. */
  async function stopWithRetries(link: PublicLink, signal: AbortSignal): Promise<void> {
    for (const pause of [...BUSY_RETRY_MS, null]) {
      try {
        return await deletePublicLink(link.id, signal);
      } catch (err) {
        if (pause === null || signal.aborted) throw err;
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    }
  }

  /** Try each link of a deleted album once more: the ones Photos knows, then any that a new read finds. Never throws. */
  async function stopAfterDeletion(source: LinkSource): Promise<void> {
    const tryEach = (list: readonly PublicLink[]) =>
      Promise.allSettled(linksTo(list, source).map((link) => deletePublicLink(link.id)));
    await tryEach(known.current.links);
    const state = await readLinks();
    if (state.available) await tryEach(state.links);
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
      return linksTo(known.current.links, { albumId, photoId: null }).some(stillOpens);
    },
    linkOf,
    photoLinkOf,
    linkedAlbumIds,
    async create(title) {
      const album = await createAlbum(title);
      changeAlbums((list) => (list.some((a) => a.id === album.id) ? list : [album, ...list]));
      return album;
    },
    async rename(album, title) {
      await updateAlbum(album.id, { title });
      changeAlbums((list) => list.map((a) => (a.id === album.id ? { ...a, title } : a)));
    },
    async setCover(album, recordId) {
      await changeAlbum(album.id, () => updateAlbum(album.id, { coverRecordId: recordId }));
      changeAlbums((list) => list.map((a) => (a.id === album.id ? { ...a, coverRecordId: recordId } : a)));
    },
    async remove(album, { anyway } = { anyway: false }) {
      const source = { albumId: album.id, photoId: null };
      const deleteIt = async () => {
        try {
          await deleteAlbum(album.id);
        } catch (err) {
          // The answer can get lost after the row was written. The row decides.
          const deleted = await listAlbums().then((list) => list.deletedIds.includes(album.id)).catch(() => false);
          if (!deleted) throw err;
        }
        gone.current.add(album.id);
        changeAlbums((list) => list.filter((a) => a.id !== album.id));
        onForget(album.id);
        return "deleted" as const;
      };
      if (anyway) {
        const outcome = await deleteIt();
        // In turn, so a link whose creation is still on its way stops too.
        void inTurn(source, () => stopAfterDeletion(source));
        return outcome;
      }
      // A computer can wait minutes for the answer to an earlier link change.
      if (!(await settlesWithin(LINK_READ_MS, running.current.get(album.id)))) return "link-may-stay";
      return inTurn(source, async () => ((await stopBeforeDeletion(source)) ? deleteIt() : "link-may-stay"));
    },
    async addMembers(album, ids) {
      await changeAlbum(album.id, () => changeAlbumMembers(album.id, { add: ids }));
      onMembership(ids, album.id, true);
    },
    async removeMembers(album, ids) {
      await changeAlbum(album.id, () => changeAlbumMembers(album.id, { remove: ids }));
      onMembership(ids, album.id, false);
    },
    createLink: (album, input) => makeLink({ albumId: album.id, photoId: null }, input),
    createPhotoLink: (photoId, input) => makeLink({ albumId: null, photoId }, input),
    changeLinkLifetime: (link, lifetime) =>
      changeLinks(link, async (links) => {
        for (const { id } of links) await updatePublicLink(id, { lifetime });
      }).finally(() => checkPicturesOf(link)),
    replaceLink: (link) =>
      changeLinks(link, async (links) => {
        await stopLinks(links.filter((l) => l.id !== link.id));
        if (gone.current.has(link.albumId)) return;
        await updatePublicLink(link.id, { rotateLink: true });
      }).finally(() => checkPicturesOf(link)),
    stopLink: (link) => changeLinks(link, stopLinks),
    photoDeleted: (id) => checkPictures((link) => link.albumId !== null || link.photoId === id),
  };
}
