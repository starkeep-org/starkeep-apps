/**
 * The full photo in place of a preview that nobody made (PHOTOS-MOBSYNC-041).
 *
 * A sync downloads previews, and leaves out an original larger than the
 * previews this phone keeps. A photo without any preview therefore stays off
 * the grid. This module picks the photos the grid reaches among those, and
 * downloads them in full, one at a time, on Wi-Fi alone.
 */

import type { DataRecord, StarkeepId } from "@starkeep/protocol-primitives";
import type { LibraryItem } from "./library";
import { canRun, jobSpec, type DeviceState } from "./work/job-graph";

/** A photo that the grid leaves out, because the phone has no file to show for it. */
export interface WaitingPhoto {
  readonly record: DataRecord;
  /** The tile right before the photo's place in the grid, or null at the top. */
  readonly after: StarkeepId | null;
}

/** The first and the last tile on screen, by their places in the grid. */
export interface TilesOnScreen {
  readonly first: number;
  readonly last: number;
}

/**
 * How old a photo is before the phone downloads it in full. The previews of a
 * new photo usually follow within this time, and each replaces megabytes.
 */
export const PREVIEW_WAIT_MS = 5 * 60_000;

/**
 * How long a windowful of full photos lasts while nobody moves the grid. An
 * import whose previews are late would otherwise pass through the top of an
 * open grid and arrive in full, photo by photo, as it would on a phone whose
 * clock runs ahead, where a new photo looks older than {@link PREVIEW_WAIT_MS}.
 */
export const WINDOWFUL_LASTS_MS = 60 * 60_000;

/**
 * The image formats that `expo-image` draws on Android. The phone downloads no
 * photo in another format, such as camera raw, because its tile would stay empty.
 * No tile paints a GIF or AVIF in place of a missing preview either
 * (`DECODED_AT_FULL_SIZE` in `library.ts`).
 */
const DRAWABLE_TYPES = new Set(
  ["jpeg", "png", "webp", "heic", "heif", "bmp", "svg", "ico"].map((format) => `image/${format}`),
);

/** Whether the phone may download a full photo that nobody tapped: on Wi-Fi, with space left. */
export function mayDownloadFullPhotos(device: DeviceState): boolean {
  return canRun(jobSpec("fetch-blobs"), device);
}

/**
 * The waiting photos whose place is on screen or at most `ahead` tiles below it.
 *
 * Each photo that waits counts as a tile here, also one too young to download.
 * Without that, every photo of a running import would be at the top of the
 * grid, and the phone would download each one in full as it grew old enough.
 */
export function waitingPhotosInReach(
  waiting: readonly WaitingPhoto[],
  items: readonly LibraryItem[],
  onScreen: TilesOnScreen,
  ahead: number,
): DataRecord[] {
  // Most grids hold none, and the grid asks at every row that scrolls past.
  if (waiting.length === 0) return [];
  const places = new Map(items.map((item, index) => [item.record.id, index + 1]));
  const inReach: DataRecord[] = [];
  for (const { record, after } of waiting) {
    if (!DRAWABLE_TYPES.has(record.type)) continue;
    const tilesBefore = after === null ? 0 : places.get(after);
    if (tilesBefore === undefined) continue;
    // A tile right above the screen would push down what the member looks at.
    if (tilesBefore <= onScreen.first && onScreen.first > 0) continue;
    if (tilesBefore + inReach.length <= onScreen.last + ahead) inReach.push(record);
  }
  return inReach;
}

/** The grid once `item`, which waited, has its file: a tile at the photo's place. */
export function withArrivedPhoto(
  grid: { readonly items: readonly LibraryItem[]; readonly waiting: readonly WaitingPhoto[] },
  item: LibraryItem,
): { readonly items: readonly LibraryItem[]; readonly waiting: readonly WaitingPhoto[] } {
  const { id } = item.record;
  const at = grid.waiting.findIndex((photo) => photo.record.id === id);
  if (at < 0) return grid;
  const { after } = grid.waiting[at]!;
  const place = after === null ? 0 : grid.items.findIndex((shown) => shown.record.id === after) + 1;
  // The tile before it has left the grid. The next read of the library finds the place.
  if (after !== null && place === 0) return grid;
  return {
    items: [...grid.items.slice(0, place), item, ...grid.items.slice(place)],
    waiting: grid.waiting
      .filter((_, index) => index !== at)
      .map((photo, index) => (index >= at && photo.after === after ? { ...photo, after: id } : photo)),
  };
}

export interface FullPhotoDownloadsDeps {
  /** The waiting photos in reach, in the grid's order. None while previews still load. */
  readonly inReach: () => readonly DataRecord[];
  /** How many tiles are in reach at once: those on screen and those ahead of them. */
  readonly windowful: () => number;
  readonly isHere: (record: DataRecord) => boolean;
  /** Asked before each file, because the phone can leave Wi-Fi or fill up between two. */
  readonly mayDownload: () => Promise<boolean>;
  readonly download: (record: DataRecord) => Promise<boolean>;
  /** Give the photo its tile. False when the grid has no place for it now. */
  readonly show: (record: DataRecord) => Promise<boolean>;
}

export interface FullPhotoDownloads {
  /** Look for photos to download. Does nothing new while a download runs, which looks again itself. */
  look(): void;
  /**
   * The member moved the grid, came back to it or asked for a sync: the limit
   * of {@link WINDOWFUL_LASTS_MS} starts over. Does nothing when no full photo
   * arrived since the last time, so every scroll event may call it.
   */
  moved(): void;
  /** Try the photos whose download failed once more, each {@link PREVIEW_WAIT_MS} after its last try at the earliest. */
  retry(): void;
  stop(): void;
}

export function createFullPhotoDownloads(deps: FullPhotoDownloadsDeps): FullPhotoDownloads {
  /** When this run of Photos last tried each photo. */
  const tried = new Map<string, number>();
  let retryAskedAt = -Infinity;
  /** When each full photo arrived since the member last moved the grid. */
  let arrivals: number[] = [];
  /** Photos with a file that got no tile. The next read of the library shows them. */
  const unplaced = new Set<string>();
  let running = false;
  let lookAgain = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  /** When the grid takes a further full photo although nobody moved it. */
  function roomAt(): number {
    const arrivedAt = arrivals.at(-deps.windowful());
    return arrivedAt === undefined ? -Infinity : arrivedAt + WINDOWFUL_LASTS_MS;
  }

  /** When the phone may ask for the photo, or never while nothing asked for another try. */
  function readyAt(record: DataRecord): number {
    const triedAt = tried.get(record.id);
    if (triedAt === undefined) return Math.max(roomAt(), record.createdAt.wallTime + PREVIEW_WAIT_MS);
    return retryAskedAt >= triedAt ? Math.max(roomAt(), triedAt + PREVIEW_WAIT_MS) : Infinity;
  }

  function next(): DataRecord | null {
    const photos = deps.inReach();
    const here = photos.find((record) => !unplaced.has(record.id) && deps.isHere(record));
    if (here) return here;
    return photos.find((record) => !deps.isHere(record) && readyAt(record) <= Date.now()) ?? null;
  }

  /** Look again once the phone may ask for the next photo in reach. */
  function waitForNextPhoto(): void {
    const waits = deps
      .inReach()
      .map((record) => readyAt(record) - Date.now())
      .filter((wait) => wait > 0 && wait < Infinity);
    if (timer !== null) clearTimeout(timer);
    timer = waits.length > 0 ? setTimeout(look, Math.min(PREVIEW_WAIT_MS, ...waits)) : null;
  }

  async function run(): Promise<void> {
    for (let photo = next(); photo !== null && !stopped; photo = next()) {
      if (!deps.isHere(photo)) {
        if (!(await deps.mayDownload())) return;
        // The member may have scrolled on meanwhile.
        if (stopped || next()?.id !== photo.id) continue;
        tried.set(photo.id, Date.now());
        if (!(await deps.download(photo))) continue;
        arrivals.push(Date.now());
      }
      if (!(await deps.show(photo))) unplaced.add(photo.id);
    }
  }

  function look(): void {
    if (stopped) return;
    if (running) {
      lookAgain = true;
      return;
    }
    running = true;
    lookAgain = false;
    void run()
      // Nobody asked for the photo, so its failure shows no error.
      .catch((err: unknown) => console.warn(`[library] could not download a full photo: ${String(err)}`))
      .finally(() => {
        running = false;
        if (stopped) return;
        if (lookAgain) look();
        else waitForNextPhoto();
      });
  }

  return {
    look,
    moved() {
      if (arrivals.length === 0) return;
      arrivals = [];
      look();
    },
    retry() {
      retryAskedAt = Date.now();
    },
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
    },
  };
}
