/**
 * What the open app does on its own: the imports and syncs `useForegroundWork`
 * starts while a member keeps Photos open, comes back to it, or sits on a
 * nearly full phone.
 *
 * The hook runs as the app runs it. Around it sit a fake camera roll behind
 * `deviceMedia` and the library's `importQuietly`, the real `readDeviceState`
 * over a fake network, disk and battery, and a node whose `sync` records what
 * each sync was asked to move.
 *
 * `importQuietly` here does what the library's does: one import pass over the
 * media store, at most `FOREGROUND_IMPORT_LIMIT` assets, the oldest first. A fix
 * that changes how the library imports changes this fake with it.
 */
import { act, renderHook } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";
import type { MobileNode } from "../src/node";
import { useForegroundWork } from "../src/ui/use-foreground-work";
import type { LibraryState, NodeState, StorageState } from "../src/ui/use-library";

/** The library's limit on one foreground import pass (`FOREGROUND_IMPORT_LIMIT` in `use-library.ts`). */
const FOREGROUND_IMPORT_LIMIT = 60;

/** The camera roll: assets the media store lists, and the ones the library has imported. */
let mockRoll: {
  waiting: number;
  imported: number;
  listeners: Set<() => void>;
};

/** The phone's conditions, as the real modules would report them. */
let mockConditions: { network: "WIFI" | "CELLULAR"; availableBytes: number; totalBytes: number };

jest.mock("../src/platform", () => ({
  deviceMedia: {
    getPermissions: async () => ({ granted: true, canAskAgain: true }),
    requestPermissions: async () => ({ granted: true, canAskAgain: true }),
    // Android's content observer: it reports a change only while it is registered.
    onChange: (listener: () => void) => {
      mockRoll.listeners.add(listener);
      return { remove: () => mockRoll.listeners.delete(listener) };
    },
  },
  mediaLocationGranted: () => true,
}));

jest.mock("../src/work/background-task", () => ({
  readRealDeviceState: () =>
    jest.requireActual("../src/work/device-state").readDeviceState({
      network: {
        getNetworkState: async () => ({
          type: mockConditions.network,
          isConnected: true,
          isInternetReachable: true,
        }),
      },
      disk: {
        readDisk: () => ({
          availableBytes: mockConditions.availableBytes,
          totalBytes: mockConditions.totalBytes,
        }),
      },
      power: {
        getPowerState: async () => ({ batteryLevel: 0.8, batteryState: 1, lowPowerMode: false }),
      },
    }),
  registerBackgroundWork: async () => undefined,
}));

/** The member takes a photo: the media store lists it, and a registered observer hears of it. */
function takePhoto(): void {
  mockRoll.waiting += 1;
  for (const listener of mockRoll.listeners) listener();
}

function fakeLibrary(): LibraryState {
  return {
    items: [],
    loading: false,
    loaded: true,
    loadingMore: false,
    hasMore: false,
    loadMoreError: null,
    error: null,
    reload: async () => undefined,
    loadMore: async () => undefined,
    importQuietly: jest.fn(async () => {
      const taken = Math.min(FOREGROUND_IMPORT_LIMIT, mockRoll.waiting);
      mockRoll.waiting -= taken;
      mockRoll.imported += taken;
      return { scanned: taken, imported: taken, skipped: 0, failed: 0, failures: [], records: [] };
    }),
    backfillDurations: async () => true,
    backfillExif: async () => true,
    backfillPosters: async () => true,
    backfillThumbHashes: async () => true,
    deriveRenditions: async () => true,
    sweepNullModified: async () => undefined,
  } as unknown as LibraryState;
}

/** What each sync the node ran was asked to move. */
let syncs: { trigger?: string; downloadFiles?: boolean }[];

/** A ready node: signed in to a cloud, or importing without signing in. */
function readyNode(options: { signedIn: boolean }): NodeState {
  const uploads = {
    stats: () => ({ state: "running" }),
    start: async () => undefined,
    stop: () => undefined,
    onChange: () => () => undefined,
    drain: async () => undefined,
  };
  const node = {
    engine: options.signedIn ? {} : null,
    uploads: options.signedIn ? uploads : null,
    importGate: () => "open",
    importWithoutPull: () => undefined,
    sync: jest.fn(async (opts: { trigger?: string; downloadFiles?: boolean } = {}) => {
      syncs.push({ trigger: opts.trigger, downloadFiles: opts.downloadFiles });
      return { rounds: 1, applied: 0, shipped: 0, elided: 0, complete: true, stalled: false };
    }),
  } as unknown as MobileNode;
  return {
    status: "ready",
    node,
    identity: {} as never,
    clock: {} as never,
    connection: options.signedIn ? ({ baseUrl: "https://photos.example" } as never) : null,
  };
}

const storage = {
  report: null,
  error: null,
  refresh: () => undefined,
  ceilings: null,
} as unknown as StorageState;

/** The app's foreground state, and the listeners the hook registered for it. */
let appState: AppStateStatus;
let appStateListeners: ((state: AppStateStatus) => void)[];

function switchApp(state: AppStateStatus): void {
  appState = state;
  for (const listener of [...appStateListeners]) listener(state);
}

async function advance(ms: number): Promise<void> {
  // A second at a time, so the promises each timer starts settle before the next fires.
  for (let left = ms; left > 0; left -= 1_000) {
    await act(async () => {
      jest.advanceTimersByTime(Math.min(1_000, left));
    });
  }
}

beforeEach(() => {
  jest.useFakeTimers();
  // The sync log lines say nothing a test reads.
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  mockRoll = { waiting: 0, imported: 0, listeners: new Set() };
  mockConditions = { network: "WIFI", availableBytes: 50_000_000_000, totalBytes: 128_000_000_000 };
  syncs = [];
  appState = "active";
  appStateListeners = [];
  Object.defineProperty(AppState, "currentState", { get: () => appState, configurable: true });
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    appStateListeners.push(listener as (state: AppStateStatus) => void);
    return {
      remove: () => {
        appStateListeners = appStateListeners.filter((l) => l !== listener);
      },
    } as ReturnType<typeof AppState.addEventListener>;
  });
});

const originalCurrentState = Object.getOwnPropertyDescriptor(AppState, "currentState");

afterEach(() => {
  if (originalCurrentState) Object.defineProperty(AppState, "currentState", originalCurrentState);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("a phone that took 300 photos in the last two weeks", () => {
  // STA-217: one opening imports at most 60 photos, and the rest wait for a
  // pull on the grid, a later return or a background window.
  it.failing(
    "shows all 300 photos while the member keeps Photos open for five minutes (PHOTOS-MOBSYNC-004)",
    async () => {
      mockRoll.waiting = 300;
      const library = fakeLibrary();

      const node = readyNode({ signedIn: false });

      renderHook(() => useForegroundWork(node, library, storage));
      await advance(5 * 60_000);

      expect(`${mockRoll.imported} of 300 photos imported`).toBe("300 of 300 photos imported");
    },
  );
});

describe("a member who returns to Photos within a minute", () => {
  // STA-225: the photo waits for a background window, a pull on the grid or
  // the next return.
  it.failing(
    "sees the photo just taken in the grid within a few seconds, without pulling down (PHOTOS-MOBSYNC-033)",
    async () => {
      const library = fakeLibrary();
      const node = readyNode({ signedIn: false });
      renderHook(() => useForegroundWork(node, library, storage));
      await advance(2_000);
      expect(library.importQuietly).toHaveBeenCalledTimes(1);

      switchApp("background");
      await advance(5_000);
      takePhoto();
      await advance(20_000);
      switchApp("active");
      await advance(5_000);

      expect(`${mockRoll.waiting} photo(s) not yet in the grid`).toBe(
        "0 photo(s) not yet in the grid",
      );
    },
  );
});

describe("a signed-in phone on Wi-Fi with less than a tenth of its storage free", () => {
  // STA-224: a sync while Photos is open downloads previews whatever the space
  // left.
  it.failing(
    "downloads no previews while the member keeps Photos open (PHOTOS-MOBSYNC-030)",
    async () => {
      mockConditions = {
        network: "WIFI",
        availableBytes: 6_000_000_000,
        totalBytes: 128_000_000_000,
      };
      const library = fakeLibrary();

      const node = readyNode({ signedIn: true });

      renderHook(() => useForegroundWork(node, library, storage));
      await advance(2 * 60_000);

      expect(syncs.length).toBeGreaterThan(0);
      // The trigger of each sync that downloads files.
      expect(
        syncs.filter((sync) => sync.downloadFiles !== false).map((sync) => sync.trigger),
      ).toEqual([]);
    },
  );
});
