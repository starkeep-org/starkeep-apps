/**
 * Photos without a preview on an open phone: the real `useLibrary` and
 * `useForegroundWork` over a database in memory and a cloud that a test
 * scripts. `__tests__/waiting-photos.test.ts` covers which photos the phone
 * downloads, and when.
 */
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react-native";
import { AppState } from "react-native";
import { createDataRecord, createHLCClock, type DataRecord } from "@starkeep/protocol-primitives";
import { MockDatabaseAdapter } from "@starkeep/storage-adapter";
import { LibraryRow } from "../src/ui/LibraryGrid";
import { useForegroundWork, type ForegroundWork } from "../src/ui/use-foreground-work";
import { libraryPageSize, useLibrary, type NodeState, type StorageState } from "../src/ui/use-library";

const MINUTE = 60_000;

let mockNetwork: "WIFI" | "CELLULAR";
let mockFreeFraction: number;
let mockNetworkListeners: Set<(event: unknown) => void>;

jest.mock("expo-image", () => {
  const { View } = jest.requireActual("react-native");
  return { Image: (props: object) => <View testID="picture" {...props} /> };
});
jest.mock("../src/platform", () => ({
  // No previews of a photo that is not the phone's own (`deriveForRecord`).
  deriveRecordFor: async () => null,
  removeUpgradeCopies: () => undefined,
  // The camera roll stays out: a phone without access imports nothing.
  deviceMedia: {
    getPermissions: async () => ({ granted: false, canAskAgain: false }),
    requestPermissions: async () => ({ granted: false, canAskAgain: false }),
    onChange: () => ({ remove: () => undefined }),
  },
  mediaLocationGranted: () => true,
  onNetworkChange: (listener: (event: unknown) => void) => {
    mockNetworkListeners.add(listener);
    return { remove: () => mockNetworkListeners.delete(listener) };
  },
}));
jest.mock("../src/work/node-handle", () => ({}));
jest.mock("../src/work/background-task", () => ({ registerBackgroundWork: async () => undefined }));
jest.mock("../src/work/phone-conditions", () => {
  const { readDeviceState, readPhoneConditions } = jest.requireActual("../src/work/device-state");
  const phone = {
    network: { getNetworkState: async () => ({ type: mockNetwork, isConnected: true, isInternetReachable: true }) },
    disk: { readDisk: () => ({ availableBytes: mockFreeFraction * 1_000, totalBytes: 1_000 }) },
  };
  return {
    readRealDeviceState: () => readDeviceState(phone),
    readRealConditions: (event?: unknown) => readPhoneConditions(phone, event),
  };
});

let clock: ReturnType<typeof createHLCClock>;
let database: MockDatabaseAdapter;
/** Keys whose file is on the phone. */
let files: Set<string>;
/** The keys of the files that the phone asked the cloud for by itself, in order. */
let asked: string[];
/** Holds the download of these keys open. */
let slow: Set<string>;
/** Puts Photos in the background, or opens it again. */
let setAppState: (state: "active" | "background") => void;
let seq = 0;
let syncs = 0;

/** A photo of a camera's size from the computer. The phone holds its record alone. */
async function addFromComputer(count = 1, type = "image/jpeg"): Promise<DataRecord[]> {
  const added: DataRecord[] = [];
  for (let i = 0; i < count; i += 1) {
    seq += 1;
    const record = createDataRecord(
      {
        type,
        originAppId: "photos",
        contentHash: String(seq).padStart(64, "0"),
        objectStorageKey: `common-data/image/${seq}`,
        sizeBytes: 4_000_000,
        originalFilename: `IMG_${seq}.jpg`,
        fidelity: 4_032,
      },
      clock,
    );
    await database.put(record);
    added.push(record);
  }
  return added;
}

async function addPreview(photo: DataRecord): Promise<DataRecord> {
  const preview = createDataRecord(
    {
      type: "image/avif",
      originAppId: "photos",
      contentHash: photo.contentHash!.replace(/^0/, "f"),
      objectStorageKey: `${photo.objectStorageKey}-640`,
      sizeBytes: 40_000,
      originalFilename: null,
      parentId: photo.id,
      standInRole: "smaller",
      fidelity: 640,
    },
    clock,
  );
  await database.put(preview);
  return preview;
}

function phone(): NodeState {
  // A sync brings no row, as when the phone already knows every photo.
  const exchange = async () => {
    syncs += 1;
    return { rounds: 1, applied: 0, shipped: 0, elided: 0, complete: true, stalled: false };
  };
  return {
    status: "ready",
    node: {
      databaseAdapter: database,
      objectStorage: { localFileUriFor: (key: string) => (files.has(key) ? `file:///${key}` : null) },
      mediaAliases: null,
      motionIndex: null,
      librarySettings: { standards: () => undefined },
      engine: {},
      uploads: { stats: () => ({ state: "stopped" }), start: async () => undefined, stop: () => undefined, onChange: () => () => undefined },
      importGate: () => "open",
      importWithoutPull: () => undefined,
      syncDrive: exchange,
      syncPhotos: exchange,
      onChannelEnd: () => () => undefined,
      owesChange: () => false,
      notices: null,
      fetchBlob: async ({ objectStorageKey: key }: DataRecord) => {
        asked.push(key);
        if (slow.has(key)) await new Promise(() => undefined);
        files.add(key);
        return true;
      },
    },
    identity: { nodeId: "phone", created: false },
    clock: createHLCClock({ nodeId: "phone" }),
    connection: { baseUrl: "https://photos.example" },
  } as unknown as NodeState;
}

const storage = { report: null, error: null, refresh: () => undefined, ceilings: null } as unknown as StorageState;

async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 1_000) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(Math.min(1_000, left));
    });
  }
}

/** The member opens Photos and keeps it open. */
async function openPhotos() {
  let node = phone();
  let work: ForegroundWork;
  const { result, unmount, rerender } = renderHook(() => {
    const library = useLibrary(node);
    work = useForegroundWork(node, library, storage);
    return library;
  });
  await pass(3_000);
  return {
    unmount,
    /** Photos opens its library again, as after a sign-in. */
    openLibraryAgain: async () => {
      node = phone();
      rerender({});
      await pass(3_000);
    },
    item: (record: DataRecord) => result.current.items.find((item) => item.record.id === record.id),
    ids: () => result.current.items.map((item) => item.record.id),
    reload: () => act(async () => result.current.reload()),
    loadMore: () => act(async () => result.current.loadMore()),
    error: () => result.current.error,
    noteOnScreen: (first: number, last: number) => act(async () => result.current.noteOnScreen({ first, last })),
    noteMemberHere: () => act(async () => result.current.noteMemberHere()),
    syncNow: () => act(async () => work.syncNow()),
    pullDown: () => act(async () => void work.catchUpNow()),
  };
}

function join(network: typeof mockNetwork): void {
  mockNetwork = network;
  act(() => {
    for (const listener of mockNetworkListeners) {
      listener({ type: network, isConnected: true, isInternetReachable: true });
    }
  });
}

const originalCurrentState = Object.getOwnPropertyDescriptor(AppState, "currentState");
beforeEach(async () => {
  jest.useFakeTimers();
  // It keeps the `Date.now` it finds, which must be the fake one.
  clock = createHLCClock({ nodeId: "computer" });
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  let appState = "active";
  Object.defineProperty(AppState, "currentState", { get: () => appState, configurable: true });
  const appStateListeners = new Set<(state: "active" | "background") => void>();
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    appStateListeners.add(listener as (state: "active" | "background") => void);
    return { remove: () => appStateListeners.delete(listener as (state: "active" | "background") => void) } as ReturnType<
      typeof AppState.addEventListener
    >;
  });
  setAppState = (state) => {
    appState = state;
    act(() => appStateListeners.forEach((listener) => listener(state)));
  };
  mockNetwork = "WIFI";
  mockFreeFraction = 0.5;
  mockNetworkListeners = new Set();
  database = new MockDatabaseAdapter();
  await database.init();
  files = new Set();
  asked = [];
  slow = new Set();
  seq = 0;
  syncs = 0;
});
afterEach(() => {
  if (originalCurrentState) Object.defineProperty(AppState, "currentState", originalCurrentState);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("a phone that joins Wi-Fi with Photos open", () => {
  it("shows a photo of a camera's size that has no preview in the cloud (PHOTOS-MOBSYNC-041)", async () => {
    const [photo] = await addFromComputer();
    mockNetwork = "CELLULAR";
    const photos = await openPhotos();
    await pass(6 * MINUTE);
    expect(photos.ids()).toEqual([]);
    expect(asked).toEqual([]);

    join("WIFI");
    await pass(5_000);
    expect(photos.item(photo!)?.uri).toBe(`file:///${photo!.objectStorageKey}`);
    expect(photos.error()).toBeNull();
  });
});

describe("a member on Wi-Fi who scrolls", () => {
  it("to a photo without a preview sees the photo at its place (PHOTOS-MOBSYNC-485)", async () => {
    const older = await addFromComputer(5);
    const [photo] = await addFromComputer();
    const newer = await addFromComputer(3 * libraryPageSize());
    for (const { objectStorageKey } of [...older, ...newer]) files.add(objectStorageKey);
    await pass(5 * MINUTE);
    const photos = await openPhotos();
    await photos.reload();
    expect(asked).toEqual([]);

    // The grid loads its pages as the member scrolls.
    while (photos.ids().length < older.length + newer.length) await photos.loadMore();
    const last = photos.ids().length - 1;
    await photos.noteOnScreen(last - 9, last);
    await pass(1_000);
    expect(asked).toEqual([photo!.objectStorageKey]);
    const newestFirst = [...older, photo!, ...newer].reverse().map((record) => record.id);
    expect(photos.ids()).toEqual(newestFirst);
  });
});

describe("a GIF without a preview", () => {
  it("stays off the grid on Wi-Fi, with no download, until its preview is in the cloud (PHOTOS-MOBSYNC-645)", async () => {
    const [gif] = await addFromComputer(1, "image/gif");
    const [photo] = await addFromComputer();
    await pass(6 * MINUTE);
    const photos = await openPhotos();
    expect(asked).toEqual([photo!.objectStorageKey]);
    expect(photos.ids()).toEqual([photo!.id]);

    const preview = await addPreview(gif!);
    await photos.reload();
    await pass(1_000);
    expect(photos.item(gif!)?.uri).toBe(`file:///${preview.objectStorageKey}`);
    expect(asked).not.toContain(gif!.objectStorageKey);
  });
});

describe("2,000 photos from the computer whose previews take twenty minutes", () => {
  it("leave the phone with previews, and with few of the photos in full (PHOTOS-MOBSYNC-486)", async () => {
    // Added over three minutes, so the oldest ones wait long enough first.
    const all: DataRecord[] = [];
    for (let second = 0; second < 200; second += 1) {
      all.push(...(await addFromComputer(10)));
      jest.advanceTimersByTime(1_000);
    }
    const photos = await openPhotos();
    // The previews of the oldest photos arrive first.
    for (let minute = 0; minute < 20; minute += 1) {
      for (const photo of all.slice(minute * 100, (minute + 1) * 100)) {
        files.add((await addPreview(photo)).objectStorageKey);
      }
      await photos.reload();
      await pass(MINUTE);
    }
    const full = all.filter(({ objectStorageKey }) => files.has(objectStorageKey)).length;
    expect(full).toBeGreaterThan(0);
    expect(full).toBeLessThanOrEqual(libraryPageSize() + 1);
    expect(photos.ids().length).toBeGreaterThan(full);
  }, 60_000);
});

describe("photos without previews that keep arriving at the top of an open grid", () => {
  const TILES = 10;
  const windowful = libraryPageSize() + TILES;

  /** What the grid reports after a photo arrived at its top. `grid-on-screen.test.tsx` shows it. */
  async function layOutAgain(photos: Awaited<ReturnType<typeof openPhotos>>) {
    for (let last = 1; last < TILES; last += 2) await photos.noteOnScreen(0, last);
  }
  /** An import adds photos, whose previews do not come. */
  async function addMore(photos: Awaited<ReturnType<typeof openPhotos>>) {
    await addFromComputer(2 * windowful);
    await photos.reload();
    await layOutAgain(photos);
    await pass(6 * MINUTE);
    await layOutAgain(photos);
    await pass(1_000);
  }

  it("download again once the member scrolls, comes back to Photos or turns the phone", async () => {
    const photos = await openPhotos();
    for (let i = 0; i < 100; i += 1) {
      await addFromComputer();
      await photos.reload();
      await layOutAgain(photos);
      await pass(10_000);
    }
    expect(asked).toHaveLength(windowful);

    await addMore(photos);
    expect(asked).toHaveLength(windowful);
    await photos.noteMemberHere();
    await pass(1_000);
    expect(asked).toHaveLength(2 * windowful);

    await addMore(photos);
    expect(asked).toHaveLength(2 * windowful);
    setAppState("background");
    setAppState("active");
    await pass(5_000);
    expect(asked).toHaveLength(3 * windowful);

    // A member who turns the phone sees other photos at the same scroll offset.
    await photos.noteOnScreen(windowful - TILES, windowful - 1);
    await pass(5_000);
    expect(asked.length).toBeGreaterThan(3 * windowful);
  });

  it.each(["syncNow", "pullDown"] as const)("download again after %s", async (ask) => {
    await addFromComputer(3 * windowful);
    await pass(5 * MINUTE);
    const photos = await openPhotos();
    await layOutAgain(photos);
    await pass(5_000);
    await addMore(photos);
    expect(asked).toHaveLength(windowful);
    await photos[ask]();
    await pass(5_000);
    expect(asked).toHaveLength(2 * windowful);
  });

  /** An open grid that took its windowful, with more photos in reach. */
  async function openFullGrid() {
    await addFromComputer(4 * windowful);
    await pass(5 * MINUTE);
    const photos = await openPhotos();
    await layOutAgain(photos);
    await pass(5_000);
    await addMore(photos);
    expect(asked).toHaveLength(windowful);
    return photos;
  }

  it("download no further one for a sync that nobody asked for", async () => {
    await openFullGrid();
    const before = syncs;
    join("CELLULAR");
    join("WIFI");
    await pass(10 * MINUTE);
    expect(syncs).toBeGreaterThan(before);
    expect(asked).toHaveLength(windowful);
  });

  it("fill the larger screen after a turn at the top of the grid, and no more", async () => {
    const photos = await openFullGrid();
    await photos.noteOnScreen(0, TILES + 4);
    await pass(5_000);
    expect(asked).toHaveLength(windowful + 5);
  });

  it("download one windowful more after Photos starts again, and after it opens its library again", async () => {
    const photos = await openFullGrid();
    await photos.openLibraryAgain();
    await layOutAgain(photos);
    await pass(5_000);
    expect(asked).toHaveLength(2 * windowful);
    await addMore(photos);
    expect(asked).toHaveLength(2 * windowful);
    photos.unmount();
    const next = await openPhotos();
    await layOutAgain(next);
    await pass(5_000);
    expect(asked).toHaveLength(3 * windowful);
  });

  it.each([
    ["one windowful more when the clock moves an hour ahead", 60 * MINUTE, 2 * windowful],
    ["no further one when the clock moves back", -60 * MINUTE, windowful],
  ])("download %s", async (_, by, expected) => {
    await openFullGrid();
    jest.setSystemTime(Date.now() + by);
    await pass(10 * MINUTE);
    expect(asked).toHaveLength(expected);
  });
});

describe("a phone on Wi-Fi with less than a tenth of its storage free", () => {
  it("downloads no photo in full while the member keeps Photos open (PHOTOS-MOBSYNC-030)", async () => {
    await addFromComputer(20);
    mockFreeFraction = 0.05;
    const photos = await openPhotos();
    await pass(10 * MINUTE);
    expect(asked).toEqual([]);
    expect(photos.ids()).toEqual([]);
  });
});

describe("a full photo on its way", () => {
  it("holds back no preview, and no second full photo starts beside it", async () => {
    const [large] = await addFromComputer(2);
    slow = new Set(["common-data/image/1", "common-data/image/2"]);
    await pass(6 * MINUTE);
    const photos = await openPhotos();
    expect(asked).toHaveLength(1);

    const [small] = await addFromComputer();
    const preview = await addPreview(small!);
    await photos.reload();
    await pass(2_000);
    expect(photos.item(small!)?.uri).toBe(`file:///${preview.objectStorageKey}`);
    expect(asked).toHaveLength(2);
    expect(photos.item(large!)).toBeUndefined();
  });
});

describe("a photo that the phone downloaded in full", () => {
  it("gives way to its preview, and does not download again after a start", async () => {
    const [photo] = await addFromComputer();
    await pass(6 * MINUTE);
    const first = await openPhotos();
    expect(asked).toEqual([photo!.objectStorageKey]);
    first.unmount();

    const second = await openPhotos();
    expect(second.item(photo!)?.uri).toBe(`file:///${photo!.objectStorageKey}`);
    expect(asked).toHaveLength(1);

    const preview = await addPreview(photo!);
    await second.reload();
    await pass(1_000);
    expect(asked).toEqual([photo!.objectStorageKey, preview.objectStorageKey]);
    expect(second.item(photo!)?.uri).toBe(`file:///${preview.objectStorageKey}`);
  });
});

describe("a full photo that the phone cannot draw", () => {
  it("reads \"Cannot be displayed\" on its tile, until a preview is here (PHOTOS-MOBSYNC-489)", async () => {
    const [photo] = await addFromComputer();
    await pass(6 * MINUTE);
    const photos = await openPhotos();
    const row = () => <LibraryRow row={{ items: [photos.item(photo!)!], tileSize: 100 }} onOpen={onOpen} />;
    const onOpen = () => undefined;
    const grid = render(row());
    expect(screen.queryByText("Cannot be displayed")).toBeNull();
    fireEvent(screen.getByTestId("picture"), "error", { error: "unknown image format" });
    expect(screen.getByText("Cannot be displayed")).toBeTruthy();

    await addPreview(photo!);
    await photos.reload();
    await pass(1_000);
    grid.rerender(row());
    expect(screen.queryByText("Cannot be displayed")).toBeNull();
  });
});
