/**
 * Which photos without a preview the phone downloads in full, and when. A small
 * grid stands in for the screen: a photo that arrives gets its tile, as in
 * `use-library.ts`. `__ui_tests__/full-photos.test.tsx` covers that wiring.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDataRecord, createHLCClock, type DataRecord } from "@starkeep/protocol-primitives";
import type { LibraryItem } from "../src/library";
import {
  createFullPhotoDownloads,
  mayDownloadFullPhotos,
  PREVIEW_WAIT_MS,
  waitingPhotosInReach,
  withArrivedPhoto,
  type FullPhotoDownloads,
  type TilesOnScreen,
  type WaitingPhoto,
} from "../src/waiting-photos";

const PAGE = 60;
const ON_SCREEN: TilesOnScreen = { first: 0, last: 9 };
const WIFI = { hasNetwork: true, isUnmetered: true, isCharging: false, isStorageLow: false };

let seq = 0;
function photo(type = "image/jpeg"): DataRecord {
  seq += 1;
  return createDataRecord(
    {
      type,
      originAppId: "photos",
      contentHash: String(seq).padStart(64, "0"),
      objectStorageKey: `common-data/image/${seq}`,
      sizeBytes: 4_000_000,
      originalFilename: `IMG_${seq}`,
    },
    createHLCClock({ nodeId: "computer" }),
  );
}
const photos = (count: number, type?: string) => Array.from({ length: count }, () => photo(type));
const tile = (record: DataRecord) => ({ record }) as LibraryItem;
const waitingAfter = (records: readonly DataRecord[], after: DataRecord | null): WaitingPhoto[] =>
  records.map((record) => ({ record, after: after?.id ?? null }));

/** A grid of `items`, with photos that wait, over a cloud that holds every file but the `missing` ones. */
function openGrid(start: { items?: readonly DataRecord[]; waiting: readonly WaitingPhoto[] }) {
  const grid = {
    items: (start.items ?? []).map(tile) as readonly LibraryItem[],
    waiting: start.waiting,
    onScreen: ON_SCREEN,
    device: WIFI,
    missing: new Set<string>(),
    /** The photos the phone asked the cloud for, in order. */
    asked: [] as string[],
    here: new Set<string>(),
    onDownload: (_count: number): void => undefined,
    ids: () => grid.items.map((item) => item.record.id),
  };
  downloads = createFullPhotoDownloads({
    inReach: () => waitingPhotosInReach(grid.waiting, grid.items, grid.onScreen, PAGE),
    windowful: () => grid.onScreen.last - grid.onScreen.first + 1 + PAGE,
    isHere: (record) => grid.here.has(record.id),
    mayDownload: async () => mayDownloadFullPhotos(grid.device),
    download: async (record) => {
      grid.asked.push(record.id);
      grid.onDownload(grid.asked.length);
      if (grid.missing.has(record.id)) return false;
      grid.here.add(record.id);
      return true;
    },
    show: async (record) => {
      const next = withArrivedPhoto(grid, tile(record));
      const placed = next.items !== grid.items;
      grid.items = next.items;
      grid.waiting = next.waiting;
      return placed;
    },
  });
  return grid;
}

let downloads: FullPhotoDownloads;
const settle = () => vi.advanceTimersByTimeAsync(0);
async function look(): Promise<void> {
  downloads.look();
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  downloads.stop();
  vi.useRealTimers();
});

describe("an import of 2,000 photos without previews", () => {
  it("downloads what the grid reaches, in the grid's order, and more only as the member scrolls", async () => {
    const all = photos(2_000);
    vi.advanceTimersByTime(PREVIEW_WAIT_MS);
    const grid = openGrid({ waiting: waitingAfter(all, null) });
    await look();
    const first = grid.asked.length;
    expect(first).toBe(ON_SCREEN.last + PAGE + 1);
    expect(grid.ids()).toEqual(all.slice(0, first).map((record) => record.id));

    for (let i = 0; i < 5; i += 1) await look();
    expect(grid.asked).toHaveLength(first);

    grid.onScreen = { first: 40, last: 49 };
    downloads.moved();
    await settle();
    expect(grid.asked).toHaveLength(first + 40);
    expect(grid.ids()).toEqual(all.slice(0, first + 40).map((record) => record.id));
  });

  it("asks for a bounded number when the cloud holds no file of any", async () => {
    const all = photos(2_000);
    vi.advanceTimersByTime(PREVIEW_WAIT_MS);
    const grid = openGrid({ waiting: waitingAfter(all, null) });
    all.forEach((record) => grid.missing.add(record.id));
    for (let i = 0; i < 5; i += 1) await look();
    expect(grid.asked).toHaveLength(ON_SCREEN.last + PAGE + 1);
  });

  it("downloads no more while the oldest photos of a running import grow old first", async () => {
    // Ten photos a second, the newest at the top of the grid.
    const all: DataRecord[] = [];
    for (let second = 0; second < 200; second += 1) {
      all.unshift(...photos(10));
      vi.advanceTimersByTime(1_000);
    }
    const grid = openGrid({ waiting: waitingAfter(all, null) });
    const inReach = all.slice(0, ON_SCREEN.last + PAGE + 1).map((record) => record.id);
    for (let minute = 0; minute < 10; minute += 1) {
      await look();
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect([...grid.asked].sort()).toEqual([...inReach].sort());
  });
});

describe("an import of a photo every ten seconds, with nobody at the phone", () => {
  /** 1,000 photos, each with its preview `previewAfterMs` later, on a phone whose clock runs `aheadMs` ahead. */
  async function runImport(previewAfterMs: number, aheadMs = 0) {
    const grid = openGrid({ waiting: [] });
    const added: DataRecord[] = [];
    for (let i = 0; i < 1_000; i += 1) {
      const [next] = photos(1);
      const createdAt = { ...next!.createdAt, wallTime: next!.createdAt.wallTime - aheadMs };
      added.push({ ...next!, createdAt });
      grid.waiting = [{ record: added.at(-1)!, after: null }, ...grid.waiting];
      const previewed = added[i - previewAfterMs / 10_000];
      if (previewed) Object.assign(grid, withArrivedPhoto(grid, tile(previewed)));
      await look();
      await vi.advanceTimersByTimeAsync(10_000);
    }
    return grid;
  }
  const windowful = ON_SCREEN.last + PAGE + 1;

  it.each([
    ["when the previews take six minutes", 6 * 60_000, 0],
    ["when the phone's clock runs ten minutes ahead", 60_000, 10 * 60_000],
  ])("downloads at most one windowful an hour %s (PHOTOS-MOBSYNC-486)", async (_, previewAfterMs, aheadMs) => {
    const grid = await runImport(previewAfterMs, aheadMs);
    // 1,000 photos take 2.8 hours.
    expect(grid.asked.length).toBeLessThanOrEqual(3 * windowful);
  });

  it("goes on at once when the member moves the grid", async () => {
    const grid = await runImport(Infinity);
    const before = grid.asked.length;
    await look();
    expect(grid.asked).toHaveLength(before);
    downloads.moved();
    await settle();
    expect(grid.asked.length).toBeGreaterThan(before);
  });
});

describe("a photo that has just arrived", () => {
  it("waits five minutes for its previews, and then downloads with no other event", async () => {
    const [fresh] = photos(1);
    const grid = openGrid({ waiting: waitingAfter([fresh!], null) });
    await look();
    await vi.advanceTimersByTimeAsync(PREVIEW_WAIT_MS - 1_000);
    expect(grid.asked).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(grid.ids()).toEqual([fresh!.id]);
  });
});

describe("before each full photo", () => {
  it("stops when the phone leaves Wi-Fi between two files, and goes on once it is back", async () => {
    const all = photos(5);
    vi.advanceTimersByTime(PREVIEW_WAIT_MS);
    const grid = openGrid({ waiting: waitingAfter(all, null) });
    grid.onDownload = (count) => {
      if (count === 2) grid.device = { ...WIFI, isUnmetered: false };
    };
    await look();
    expect(grid.asked).toHaveLength(2);
    await look();
    expect(grid.asked).toHaveLength(2);

    // The refused photo counts as not tried yet.
    grid.device = WIFI;
    await look();
    expect(grid.ids()).toEqual(all.map((record) => record.id));
  });

  it("stops when less than a tenth of the phone's storage is left", async () => {
    const all = photos(5);
    vi.advanceTimersByTime(PREVIEW_WAIT_MS);
    const grid = openGrid({ waiting: waitingAfter(all, null) });
    grid.onDownload = (count) => {
      if (count === 3) grid.device = { ...WIFI, isStorageLow: true };
    };
    await look();
    expect(grid.asked).toHaveLength(3);
  });
});

describe("a full photo whose download failed", () => {
  it("holds back no other photo, and is tried again after five minutes at the earliest", async () => {
    const all = photos(3);
    vi.advanceTimersByTime(PREVIEW_WAIT_MS);
    const grid = openGrid({ waiting: waitingAfter(all, null) });
    grid.missing.add(all[0]!.id);
    await look();
    expect(grid.ids()).toEqual([all[1]!.id, all[2]!.id]);

    // Nothing asks for another try.
    await vi.advanceTimersByTimeAsync(2 * PREVIEW_WAIT_MS);
    await look();
    expect(grid.asked).toHaveLength(3);

    downloads.retry();
    await look();
    expect(grid.asked).toHaveLength(4);
    downloads.retry();
    await look();
    expect(grid.asked).toHaveLength(4);
    grid.missing.clear();
    await vi.advanceTimersByTimeAsync(PREVIEW_WAIT_MS);
    expect(grid.ids()).toEqual(all.map((record) => record.id));
  });

  it("arrives with no other event when its file reached the cloud within those five minutes", async () => {
    const [late] = photos(1);
    vi.advanceTimersByTime(PREVIEW_WAIT_MS);
    const grid = openGrid({ waiting: waitingAfter([late!], null) });
    grid.missing.add(late!.id);
    await look();
    await vi.advanceTimersByTimeAsync(60_000);

    // The cloud's notice of the file, and the sync that follows it.
    grid.missing.clear();
    downloads.retry();
    await look();
    expect(grid.asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(PREVIEW_WAIT_MS - 60_000);
    expect(grid.ids()).toEqual([late!.id]);
  });
});

describe("a file that the phone never downloads by itself", () => {
  it.each(["video/mp4", "image/dng", "image/cr2", "image/tiff", "image/gif", "image/avif"])("is %s", async (type) => {
    const all = photos(3, type);
    vi.advanceTimersByTime(PREVIEW_WAIT_MS);
    const grid = openGrid({ waiting: waitingAfter(all, null) });
    await look();
    await vi.advanceTimersByTimeAsync(2 * PREVIEW_WAIT_MS);
    expect(grid.asked).toEqual([]);
  });
});

describe("a waiting photo whose file is on the phone", () => {
  it("gets its tile with no download, on any network", async () => {
    const [arrived] = photos(1);
    const grid = openGrid({ waiting: waitingAfter([arrived!], null) });
    grid.device = { ...WIFI, isUnmetered: false };
    grid.here.add(arrived!.id);
    await look();
    expect(grid.ids()).toEqual([arrived!.id]);
    expect(grid.asked).toEqual([]);
  });
});

describe("the places of waiting photos", () => {
  it("cost a grid without any no walk over its tiles, which every row that scrolls past would repeat", () => {
    const items = photos(3).map(tile);
    const map = vi.spyOn(items, "map");
    expect(waitingPhotosInReach([], items, ON_SCREEN, PAGE)).toEqual([]);
    expect(map).not.toHaveBeenCalled();
  });

  it("are between the right tiles, also after a later photo arrived first", () => {
    const [a, b] = photos(2).map((record) => record) as [DataRecord, DataRecord];
    const [w1, w2, w3] = photos(3) as [DataRecord, DataRecord, DataRecord];
    let grid: Parameters<typeof withArrivedPhoto>[0] = {
      items: [tile(a), tile(b)],
      waiting: waitingAfter([w1, w2, w3], a),
    };
    for (const record of [w2, w3, w1]) grid = withArrivedPhoto(grid, tile(record));
    expect(grid.items.map((item) => item.record.id)).toEqual([a, w1, w2, w3, b].map((record) => record.id));
    expect(grid.waiting).toEqual([]);
  });

  it("are out of reach above the screen, so the tiles on screen stay where they are", () => {
    const shown = photos(100);
    const items = shown.map(tile);
    const [above, between, below, far] = photos(4) as [DataRecord, DataRecord, DataRecord, DataRecord];
    const waiting = [
      ...waitingAfter([above], shown[9]!),
      ...waitingAfter([between], shown[25]!),
      ...waitingAfter([below], shown[34]!),
      ...waitingAfter([far], shown[60]!),
    ];
    expect(waitingPhotosInReach(waiting, items, { first: 20, last: 29 }, 20)).toEqual([between, below]);
  });
});
