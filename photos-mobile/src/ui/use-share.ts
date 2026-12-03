/**
 * "Share" in the viewer: Android's share sheet, and the buttons it hands back.
 *
 * The request itself is `photos/share-request.ts`. This hook gathers what the
 * request needs from the node, opens the sheet, and routes a pressed button
 * ("Create link", "Add to album") to the screen that answers it.
 */

import { useCallback, useEffect, useRef } from "react";
import { Alert } from "react-native";
import type { LibraryItem } from "../library";
import { loadSendSourcesFor, shareSheet } from "../platform";
import {
  buildShareRequest,
  shareActions,
  stripWindow,
  type ShareActionId,
} from "../photos/share-request";
import type { NodeState } from "./use-library";

/** Android 14, which shows Photos' buttons in the share sheet. */
const SDK_CUSTOM_ACTIONS = 34;
/** Android 15, which shows the strip of nearby photos. */
const SDK_STRIP = 35;

export interface ShareTargets {
  /** "Create link" for these records. Absent, no link button appears. */
  readonly onCreateLink?: ((recordIds: readonly string[]) => void) | undefined;
  /** "Add to album" for these records. Absent, no album button appears. */
  readonly onAddToAlbum?: ((recordIds: readonly string[]) => void) | undefined;
}

export interface ShareControl {
  /** Whether this phone can open the share sheet at all. */
  readonly available: boolean;
  /** Whether the share sheet shows Photos' buttons, so the viewer's menu need not repeat them. */
  readonly sheetShowsButtons: boolean;
  /** Open the share sheet on `item`, with its neighbors in `page` in the strip. */
  share(item: LibraryItem, page: readonly LibraryItem[]): Promise<void>;
}

export function useShare(node: NodeState, targets: ShareTargets): ShareControl {
  const ready = node.status === "ready" ? node : null;
  // The latest targets, read when a button comes back, so a press never lands
  // on a screen state from before the sheet opened.
  const latest = useRef(targets);
  latest.current = targets;

  useEffect(() => {
    if (!shareSheet) return;
    const subscription = shareSheet.addListener("onAction", (event) => {
      const recordIds = event.recordIds;
      if (recordIds.length === 0) return;
      const action = event.action as ShareActionId;
      if (action === "create-link") latest.current.onCreateLink?.(recordIds);
      else if (action === "add-to-album") latest.current.onAddToAlbum?.(recordIds);
    });
    return () => subscription.remove();
  }, []);

  const share = useCallback(
    async (item: LibraryItem, page: readonly LibraryItem[]) => {
      if (!ready || !shareSheet) return;
      const sdkInt = shareSheet.sdkInt;
      const at = Math.max(0, page.findIndex((candidate) => candidate.record.id === item.record.id));
      // Below Android 15 the sheet shows no strip, so the neighbors would only
      // cost the stand-in query.
      const window = sdkInt >= SDK_STRIP && page.length > 0 ? stripWindow(page, at) : { items: [item], at: 0 };
      const sources = await loadSendSourcesFor(
        ready.node,
        window.items.map((candidate) => candidate.record),
      );
      const actions =
        sdkInt >= SDK_CUSTOM_ACTIONS
          ? shareActions({
              links: latest.current.onCreateLink !== undefined,
              albums: latest.current.onAddToAlbum !== undefined,
            })
          : [];
      const request = buildShareRequest(
        window.items.map((candidate) => ({
          record: candidate.record,
          paintedUri: candidate.uri,
          ownUri: candidate.playbackUri,
        })),
        window.at,
        sources,
        actions,
      );
      if (request.kind === "link") {
        latest.current.onCreateLink?.([request.recordId]);
        return;
      }
      if (request.kind === "nothing") {
        Alert.alert(
          "Not ready to send",
          "This photo's preview isn't on this phone yet. Try again once it has loaded.",
        );
        return;
      }
      await shareSheet.share(request.items, request.focused, request.actions, null);
    },
    [ready],
  );

  return {
    available: shareSheet !== null && ready !== null,
    sheetShowsButtons: (shareSheet?.sdkInt ?? 0) >= SDK_CUSTOM_ACTIONS,
    share,
  };
}

/** Open the share sheet with a link's address. "Send link" on the link screen. */
export async function shareLinkAddress(address: string, title: string | null): Promise<void> {
  await shareSheet?.shareText(address, title);
}

/**
 * Put a link's address on the clipboard. Resolves false when this binary has
 * no share module to do it with.
 */
export function copyLinkAddress(address: string): boolean {
  if (!shareSheet) return false;
  shareSheet.copyText(address, "Public link");
  return true;
}
