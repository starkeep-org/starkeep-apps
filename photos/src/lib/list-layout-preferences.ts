import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useNarrowViewport } from "./use-narrow-viewport";

/**
 * How the photo list is laid out, as the viewer last left it.
 *
 * These are display preferences for one person on one machine, not library
 * state, so they live in localStorage and never travel with the photos. A
 * browser that refuses storage simply gets the defaults every time, which is a
 * slightly forgetful list rather than a broken one.
 */
export interface ListLayoutPreferences {
  rowHeight: number;
  groupByDate: boolean;
  othersPhotos: OthersPhotos;
}

/** Where the photos of other members stand: in a place of their own, or among the own ones. */
export type OthersPhotos = "separate" | "timeline";

export const ROW_HEIGHT_MIN = 100;
export const ROW_HEIGHT_MAX = 480;
export const ROW_HEIGHT_STEP = 10;

/**
 * Default row heights, which differ by device because the same row height means
 * different things on the two: 320 px is a comfortable band on a desktop and
 * most of a phone screen. A viewer who moves the slider overrides both, and the
 * override then applies at every width — an explicit choice outranks a guess
 * made from the viewport.
 */
export const DESKTOP_DEFAULT_ROW_HEIGHT = 320;
export const MOBILE_DEFAULT_ROW_HEIGHT = 180;

const STORAGE_KEY = "starkeep:photos:listLayout";

/**
 * What is actually persisted. `rowHeight` is null while the viewer has never
 * chosen one, which is what keeps the default responsive to the viewport
 * instead of freezing whichever width the app first opened at.
 */
interface StoredPreferences {
  rowHeight: number | null;
  groupByDate: boolean;
  othersPhotos: OthersPhotos;
}

const UNSET: StoredPreferences = { rowHeight: null, groupByDate: false, othersPhotos: "separate" };

function clampRowHeight(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(ROW_HEIGHT_MAX, Math.max(ROW_HEIGHT_MIN, Math.round(value)));
}

function parse(raw: string | null): StoredPreferences {
  if (raw === null) return UNSET;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredPreferences>;
    return {
      rowHeight: clampRowHeight(parsed.rowHeight),
      groupByDate: parsed.groupByDate === true,
      othersPhotos: parsed.othersPhotos === "timeline" ? "timeline" : "separate",
    };
  } catch {
    return UNSET;
  }
}

// Several parts of the page read the preferences, and all of them follow a change.
const listeners = new Set<() => void>();
/** What the viewer chose in a browser that refuses storage. Lost with the page. */
let unsaved: string | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function readRaw(): string | null {
  if (unsaved !== null) return unsaved;
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function write(patch: Partial<ListLayoutPreferences>): void {
  const previous = parse(readRaw());
  const next = JSON.stringify({
    ...previous,
    ...patch,
    rowHeight: patch.rowHeight === undefined ? previous.rowHeight : clampRowHeight(patch.rowHeight),
  });
  try {
    localStorage.setItem(STORAGE_KEY, next);
    unsaved = null;
  } catch {
    unsaved = next;
  }
  for (const listener of listeners) listener();
}

export function useListLayoutPreferences(): [
  ListLayoutPreferences,
  (patch: Partial<ListLayoutPreferences>) => void,
] {
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  const stored = useMemo(() => parse(raw), [raw]);
  const narrow = useNarrowViewport();
  const update = useCallback(write, []);
  const rowHeight =
    stored.rowHeight ?? (narrow ? MOBILE_DEFAULT_ROW_HEIGHT : DESKTOP_DEFAULT_ROW_HEIGHT);
  return [{ rowHeight, groupByDate: stored.groupByDate, othersPhotos: stored.othersPhotos }, update];
}
