/**
 * Who views the member's photos, and whose photos the member may view.
 *
 * Only Photos in the cloud has views. On a computer, and on a cloud that is
 * too old for them, `views` stays null and the page offers nothing about them.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { FORCE_REMOTE } from "./data-source-context";
import { AppNotAllowedError } from "./app-refusal";
import { requestOwnApi, RequestFailedError } from "./data-server-client";

/** Somebody who views the member's photos, or a link that nobody has accepted yet. */
export interface GivenView {
  readonly id: string;
  /** Null while the link waits. */
  readonly viewerEmail: string | null;
  /** When a waiting link stops working, in milliseconds. Null once somebody accepted it. */
  readonly expiresAt: number | null;
}

/** Another member's photos that the member may view. */
export interface ReceivedView {
  readonly id: string;
  readonly ownerEmail: string;
}

export interface LibraryViews {
  readonly given: readonly GivenView[];
  readonly received: readonly ReceivedView[];
}

const JSON_BODY = { "Content-Type": "application/json" };
const PATH = "/api/library-views";

/** The pause before a list that failed is asked for again. It doubles up to the longest. */
const RETRY_FIRST_MS = 500;
const RETRY_LONGEST_MS = 30_000;

/** Make a link. The code appears in this one answer and nowhere else. */
export function createView(): Promise<{ id: string; code: string; expiresAt: number }> {
  return requestOwnApi(PATH, { method: "POST" });
}

export function acceptView(code: string): Promise<ReceivedView> {
  return requestOwnApi(`${PATH}/accept`, { method: "POST", headers: JSON_BODY, body: JSON.stringify({ code }) });
}

export interface LibraryViewsState {
  /** Null until the cloud has answered, and where Photos has no views. */
  readonly views: LibraryViews | null;
  /** Whether the first question for the list has ended, with a list or without. */
  readonly asked: boolean;
  /** Read the list again. Null when the cloud did not answer it. */
  readonly reload: () => Promise<LibraryViews | null>;
  /** End a view, from either side, or a link that waits. */
  readonly end: (viewId: string) => Promise<void>;
  /** Open the dialog that makes a link. */
  readonly invite: () => void;
  /** Go to another member's photos, or with null back to the own ones. */
  readonly openLibrary: (viewId: string | null) => void;
}

const NONE: LibraryViewsState = {
  views: null,
  asked: true,
  reload: async () => null,
  end: async () => {},
  invite: () => {},
  openLibrary: () => {},
};
const LibraryViewsContext = createContext<LibraryViewsState>(NONE);
export const LibraryViewsProvider = LibraryViewsContext.Provider;
export const useLibraryViews = (): LibraryViewsState => useContext(LibraryViewsContext);

export function useLibraryViewsState({
  invite,
  openLibrary,
  viewId: open,
}: Pick<LibraryViewsState, "invite" | "openLibrary"> & {
  /** The view that the page shows, which closes when the member ends it. */
  viewId: string | null;
}): LibraryViewsState {
  const [views, setViews] = useState<LibraryViews | null>(null);
  const [asked, setAsked] = useState(!FORCE_REMOTE);
  const read = useCallback(async () => {
    const list = await requestOwnApi<LibraryViews>(PATH);
    setViews(list);
    return list;
  }, []);
  const reload = useCallback(async () => {
    if (!FORCE_REMOTE) return null;
    try {
      return await read();
    } catch (err) {
      console.warn("[library-views] the list did not load:", err);
      return null;
    }
  }, [read]);
  // A busy cloud must not hide the other members' photos for the whole visit,
  // so the first list is asked for until it comes or the cloud refuses it.
  useEffect(() => {
    if (!FORCE_REMOTE) return;
    let wanted = true;
    void (async () => {
      for (let pause = RETRY_FIRST_MS; wanted; pause = Math.min(pause * 2, RETRY_LONGEST_MS)) {
        try {
          await read();
          return;
        } catch (err) {
          console.warn("[library-views] the list did not load:", err);
          if (err instanceof AppNotAllowedError) return;
          if (err instanceof RequestFailedError && err.status < 500 && err.status !== 429) return;
        } finally {
          setAsked(true);
        }
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    })();
    return () => {
      wanted = false;
    };
  }, [read]);
  const end = useCallback(
    async (viewId: string) => {
      await requestOwnApi(`${PATH}/${viewId}`, { method: "DELETE" });
      setViews(
        (list) =>
          list && {
            given: list.given.filter((v) => v.id !== viewId),
            received: list.received.filter((v) => v.id !== viewId),
          },
      );
      if (viewId === open) openLibrary(null);
    },
    [open, openLibrary],
  );
  return useMemo(
    () => ({ views, asked, reload, end, invite, openLibrary }),
    [views, asked, reload, end, invite, openLibrary],
  );
}
