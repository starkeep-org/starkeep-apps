/**
 * The member's public links, as the phone's screens read and change them.
 *
 * The calls are `photos/public-links.ts`. This hook keeps the list current, so
 * the Albums tab can mark shared albums and the link screen can find a link
 * made on another device (PHOTOS-MOB-129).
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { currentLinkChannel } from "../platform";
import {
  createLinkClient,
  sharedAlbumIdsOf,
  type LinkClient,
  type LinkList,
  type LinkProblem,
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
}

export function useLinks(node: NodeState): LinksState {
  const ready = node.status === "ready" ? node : null;
  const client = useMemo(
    () =>
      ready
        ? createLinkClient({
            channel: currentLinkChannel,
            syncOnce: () => ready.node.sync({ trigger: "link" }),
          })
        : null,
    [ready],
  );
  const [list, setList] = useState<LinkList | null>(null);
  const [problem, setProblem] = useState<LinkProblem | null>(null);

  const refresh = useCallback(async () => {
    if (!client) return;
    const result = await client.list();
    if (result.ok) {
      setList(result.value);
      setProblem(null);
    } else {
      // No album shows "Shared" while the cloud cannot answer, as on the web.
      setList(null);
      setProblem(result.problem);
    }
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const sharedAlbumIds = useMemo(
    () => (list ? sharedAlbumIdsOf(list.links, Date.now()) : new Set<string>()),
    [list],
  );

  return { client, list, problem, sharedAlbumIds, refresh };
}
