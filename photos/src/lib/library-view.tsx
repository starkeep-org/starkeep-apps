/**
 * Which library the components below read: the member's own, or another
 * member's through a view. Every component that reads, caches or writes asks
 * here. The page mounts one tree per library, so no cache serves two of them:
 * the same file has the same id in both.
 */
import { createContext, useContext } from "react";

const ViewIdContext = createContext<string | null>(null);

export const LibraryViewProvider = ViewIdContext.Provider;

/** The id of the view, or null in the member's own library. Nothing may write in a view. */
export function useViewId(): string | null {
  return useContext(ViewIdContext);
}
