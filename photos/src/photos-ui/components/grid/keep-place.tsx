import React from "react";
import { scrollPageBy } from "@/lib/use-hide-on-scroll-down";

interface KeepPlaceProps {
  /**
   * Changes whenever photos of another library may have arrived or left. Null
   * without another library, and the grid then moves as the browser has it.
   */
  others: unknown;
  children: React.ReactNode;
}

interface OnScreen {
  id: string;
  top: number;
}

/** The photos of the grid that are on the screen, the first ones that show whole before the cut one above them. */
function onScreen(root: HTMLElement | null): OnScreen[] {
  const whole: OnScreen[] = [];
  const cut: OnScreen[] = [];
  for (const tile of root?.querySelectorAll<HTMLElement>("[data-record-id]") ?? []) {
    const { top, bottom } = tile.getBoundingClientRect();
    if (bottom <= 0) continue;
    if (top >= window.innerHeight) break;
    (top >= 0 ? whole : cut).push({ id: tile.dataset.recordId!, top });
  }
  return [...whole, ...cut];
}

/** The last photo of the grid whose top is on or above the screen, or null without a grid. */
export function lastOnScreen(): string | null {
  let last: string | null = null;
  for (const tile of document.querySelectorAll<HTMLElement>("[data-keeps-place] [data-record-id]")) {
    if (tile.getBoundingClientRect().top >= window.innerHeight) break;
    last = tile.dataset.recordId!;
  }
  return last;
}

/**
 * Keeps the picture on the screen where it is while photos arrive or leave
 * above it.
 *
 * A class, because only `getSnapshotBeforeUpdate` sees the page as it was just
 * before a change. The browser's own scroll anchoring stays off here: some
 * browsers have none, none works at the top of the page, and two corrections
 * would add up.
 *
 * At the top of the page, a change of the own library moves the grid as it does
 * without another library: an upload then shows at once.
 */
export class KeepPlace extends React.Component<KeepPlaceProps, object, OnScreen[] | null> {
  private readonly root = React.createRef<HTMLDivElement>();
  /**
   * The photo that kept its place last, and where it left the page. It stays
   * the one until the member scrolls. A photo that arrived in front of it on
   * the screen would otherwise be the next to stay, and each page of a library
   * that catches up would move the picture on.
   */
  private held: (OnScreen & { scrollY: number }) | null = null;
  /** Where the grid began before the change, at the top of the page. Null further down. */
  private gridTop: number | null = null;

  override getSnapshotBeforeUpdate(previous: KeepPlaceProps): OnScreen[] | null {
    if (previous.others === null && this.props.others === null) return null;
    if (window.scrollY <= 0 && previous.others === this.props.others) return null;
    this.gridTop = window.scrollY <= 0 ? this.root.current!.getBoundingClientRect().top : null;
    const tiles = onScreen(this.root.current);
    const { held } = this;
    const now = tiles.find(({ id }) => id === held?.id);
    if (!held || !now || Math.abs(window.scrollY - held.scrollY) >= 1) return tiles;
    // The browser rounds each correction. From the first place, the fractions do not add up.
    const top = Math.abs(now.top - held.top) < 1 ? held.top : now.top;
    return [{ id: held.id, top }, ...tiles.filter((tile) => tile !== now)];
  }

  override componentDidUpdate(_props: KeepPlaceProps, _state: object, before: OnScreen[] | null): void {
    if (!before || before.length === 0) return;
    const tiles = new Map<string, HTMLElement>();
    for (const tile of this.root.current?.querySelectorAll<HTMLElement>("[data-record-id]") ?? []) {
      tiles.set(tile.dataset.recordId!, tile);
    }
    const kept = before.find(({ id }) => tiles.has(id));
    if (!kept) return;
    const moved = tiles.get(kept.id)!.getBoundingClientRect().top - kept.top;
    // At the top of the page, a message above the grid moves the whole grid down, and stays in sight.
    const withGrid =
      this.gridTop !== null && Math.abs(this.root.current!.getBoundingClientRect().top - this.gridTop - moved) < 1;
    if (!withGrid && Math.abs(moved) >= 1) scrollPageBy(moved);
    this.held = { id: kept.id, top: withGrid ? kept.top + moved : kept.top, scrollY: window.scrollY };
  }

  override render() {
    return (
      <div ref={this.root} data-keeps-place style={this.props.others === null ? undefined : { overflowAnchor: "none" }}>
        {this.props.children}
      </div>
    );
  }
}
