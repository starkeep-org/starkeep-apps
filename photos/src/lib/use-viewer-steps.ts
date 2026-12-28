/**
 * The open photo, and the photos before and after it, for a page that shows
 * the library or one album.
 */
import { useEffect, useState } from "react";
import type { AppImage } from "@/photos-lib/client";
import { stepNeighbours } from "./shown-photos";

/** How close to the last loaded photo the viewer comes before the next page loads. */
const VIEWER_LOADS_AHEAD = 10;

export function useViewerSteps({
  photoId,
  list,
  library,
  known,
  hidden,
  nextCursor,
  cannotLoad,
  loadMore,
  step,
}: {
  photoId: string | null;
  /** What the grid shows, with the photos that wait for their files: `library` itself, or an album. */
  list: AppImage[];
  /** The library as far as its pages have loaded. */
  library: AppImage[];
  /** Every photo that the page knows, in any order. */
  known: AppImage[];
  /** The photos without a file to show, which the steps pass over. */
  hidden: ReadonlySet<string>;
  nextCursor: string | null;
  /** Whether the page says that photos cannot load. */
  cannotLoad: boolean;
  loadMore: () => void;
  step: (id: string) => void;
}): { image: AppImage | null; onPrevious?: () => void; onNext?: () => void } {
  const hasMore = nextCursor !== null;
  const selectedIndex = photoId ? list.findIndex((img) => img.id === photoId) : -1;
  // A photo opened by a link, or outside the open album, still opens over
  // the library.
  const linkedIndex = photoId && selectedIndex < 0 ? library.findIndex((img) => img.id === photoId) : -1;
  const stepList = selectedIndex >= 0 ? list : library;
  const stepIndex = selectedIndex >= 0 ? selectedIndex : linkedIndex;
  // A photo from beyond the loaded pages opens too, and has no neighbours yet:
  // the page does not know the photos beside it.
  const image = stepIndex >= 0 ? stepList[stepIndex]! : (known.find((img) => img.id === photoId) ?? null);
  // The viewer steps through the same photos the grid shows, in the same
  // order, so the arrow keys land on the tile beside the one that was opened.
  const { previous, next } = stepNeighbours(stepList, stepIndex, hidden);

  // The viewer goes on past the loaded photos. It asks for the next page a few
  // photos early, so that the next photo is there when the member steps to it.
  const nearLoadedEnd =
    stepList === library && stepIndex >= 0 && (next === null || stepIndex >= stepList.length - VIEWER_LOADS_AHEAD);
  useEffect(() => {
    if (nearLoadedEnd) loadMore();
  }, [nearLoadedEnd, loadMore, nextCursor]);

  // A member can ask for the next photo before its page is here. The viewer
  // then moves on once the page arrives, unless the member did anything else
  // meanwhile or the page said that photos cannot load.
  const nextOnItsWay = stepList === library && stepIndex >= 0 && !next && hasMore;
  const [movingOnFrom, setMovingOnFrom] = useState<string | null>(null);
  useEffect(() => {
    if (movingOnFrom === null) return;
    if (movingOnFrom === photoId && nextOnItsWay && !cannotLoad) {
      // Captured, so that a second "next" is forgotten here before the viewer
      // hears it and asks again.
      const forget = () => setMovingOnFrom(null);
      window.addEventListener("click", forget, true);
      window.addEventListener("keydown", forget, true);
      return () => {
        window.removeEventListener("click", forget, true);
        window.removeEventListener("keydown", forget, true);
      };
    }
    setMovingOnFrom(null);
    if (movingOnFrom === photoId && next) step(next.id);
  }, [movingOnFrom, photoId, nextOnItsWay, cannotLoad, next, step]);

  return {
    image,
    onPrevious: previous ? () => step(previous.id) : undefined,
    onNext: next
      ? () => step(next.id)
      : nextOnItsWay
        ? () => {
            setMovingOnFrom(photoId);
            loadMore();
          }
        : undefined,
  };
}
