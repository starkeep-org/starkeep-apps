/**
 * The member's public links, as the phone's screens read and change them.
 *
 * The calls are `photos/public-links.ts`. This hook keeps the list current, so
 * the Albums tab can mark shared albums and the link screen can find a link
 * made on another device (PHOTOS-MOB-129).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sendLinkPreviews } from "../photos/link-previews";
import { currentLinkChannel, deriveRecordFor } from "../platform";
import {
  changeLanded,
  changeLink,
  createLinkClient,
  linksTo,
  sharedAlbumIdsOf,
  type LinkChange,
  type LinkClient,
  type LinkList,
  type LinkProblem,
  type LinkResult,
  type LinkSource,
  type PhotosLink,
} from "../photos/public-links";
import type { NodeState } from "./use-library";

export interface LinksState {
  readonly client: LinkClient | null;
  /** The links as last read, or null before a read succeeded. */
  readonly list: LinkList | null;
  /** Why the last read failed, or null. */
  readonly problem: LinkProblem | null;
  /** The albums whose link still opens. Empty while the cloud cannot be reached. */
  readonly sharedAlbumIds: ReadonlySet<string>;
  refresh(): Promise<void>;
  /**
   * Make a change to the link of an album or photo, then read the links again.
   * Changes to one album or photo run one after another, so a stop never
   * overtakes the creation it should undo.
   */
  change(source: LinkSource, change: LinkChange): Promise<LinkResult<null>>;
  /**
   * The links of an album or photo, live or expired, by the last read that
   * succeeded, and each link made since. They outlive a read that fails,
   * unlike {@link list}.
   */
  knownLinks(source: LinkSource): readonly PhotosLink[];
  /**
   * Try to stop each link of a deleted album once more: the ones the phone
   * knows, then any that a new read finds. Never rejects.
   */
  stopLeftovers(source: LinkSource): Promise<void>;
}

export function useLinks(node: NodeState): LinksState {
  const ready = node.status === "ready" ? node : null;
  const client = useMemo(
    () =>
      ready
        ? createLinkClient({
            channel: currentLinkChannel,
            // The link needs the photo's row in the cloud, and no file here.
            syncOnce: () => ready.node.sync({ trigger: "link", downloadFiles: false }),
            sendPreviews: (source, signal) =>
              sendLinkPreviews(
                { node: ready.node, makePreviews: (photo) => deriveRecordFor(ready.node, ready.clock, photo) },
                source,
                signal,
              ),
          })
        : null,
    [ready],
  );
  const [list, setList] = useState<LinkList | null>(null);
  const [problem, setProblem] = useState<LinkProblem | null>(null);
  const reads = useRef(0);
  /** The newest read that the screens answer by. A failed read that keeps the list does not count. */
  const shown = useRef(0);

  /**
   * The client, which also remembers the links by its newest read that
   * succeeded, whoever asked for it, and each link it made since. Each sign-in
   * has its own.
   */
  const remembering = useMemo<(LinkClient & { known(): readonly PhotosLink[] }) | null>(() => {
    if (!client) return null;
    let asks = 0;
    let known: { readonly at: number; readonly links: readonly PhotosLink[] } = { at: 0, links: [] };
    const remember = (made: LinkResult<PhotosLink>) => {
      // The read that follows can fail. Reads that started earlier miss this link.
      if (made.ok) known = { at: asks, links: [...known.links, made.value] };
      return made;
    };
    return {
      ...client,
      known: () => known.links,
      createForAlbum: async (...link) => remember(await client.createForAlbum(...link)),
      createForPhoto: async (...link) => remember(await client.createForPhoto(...link)),
      async list() {
        const at = ++asks;
        const result = await client.list();
        if (result.ok && at > known.at) known = { at, links: result.value.links };
        return result;
      },
    };
  }, [client]);

  const read = useCallback(async (onFailure: "clear" | "keep"): Promise<LinkResult<LinkList> | null> => {
    if (!remembering) return null;
    const mine = ++reads.current;
    const result = await remembering.list();
    // A newer read has answered for the screen: this one may predate a change.
    if (mine <= shown.current) return result;
    if (result.ok || onFailure === "clear") shown.current = mine;
    if (result.ok) {
      setList(result.value);
      setProblem(null);
    } else if (onFailure === "clear") {
      // No album shows "Shared" while the cloud cannot answer, as on the web.
      setList(null);
      setProblem(result.problem);
    }
    return result;
  }, [remembering]);

  const refresh = useCallback(async () => {
    await read("clear");
  }, [read]);

  useEffect(() => {
    // A read of the sign-in before this one never shows.
    shown.current = reads.current;
    void refresh();
  }, [refresh]);

  const running = useRef(new Map<string, Promise<unknown>>());
  const change = useCallback(
    (source: LinkSource, wanted: LinkChange): Promise<LinkResult<null>> => {
      const key = source.kind === "album" ? source.albumId : source.photoId;
      const work = async (): Promise<LinkResult<null>> => {
        if (!remembering) return { ok: false, problem: { kind: "busy" } };
        const result = await changeLink(remembering, source, wanted);
        // A change that failed left the links as they were, as far as the phone
        // knows, so the screens keep them. A change that landed made them stale.
        const after = await read(result.ok ? "clear" : "keep");
        if (!result.ok && after?.ok && changeLanded(linksTo(after.value.links, source), wanted)) {
          return { ok: true, value: null };
        }
        return result;
      };
      const mine = (running.current.get(key) ?? Promise.resolve()).then(work, work);
      running.current.set(key, mine);
      return mine;
    },
    [remembering, read],
  );

  const knownLinks = useCallback((source: LinkSource) => linksTo(remembering?.known() ?? [], source), [remembering]);

  const stopLeftovers = useCallback(
    async (source: LinkSource) => {
      if (!remembering) return;
      const tryEach = (all: readonly PhotosLink[]) =>
        Promise.allSettled(linksTo(all, source).map((link) => remembering.stop(link.id)));
      await tryEach(remembering.known());
      const after = await read("keep").catch(() => null);
      if (after?.ok) await tryEach(after.value.links);
    },
    [remembering, read],
  );

  const sharedAlbumIds = useMemo(
    () => (list ? sharedAlbumIdsOf(list.links, Date.now()) : new Set<string>()),
    [list],
  );

  return { client, list, problem, sharedAlbumIds, refresh, change, knownLinks, stopLeftovers };
}
