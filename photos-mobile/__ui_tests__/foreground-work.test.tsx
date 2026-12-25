/**
 * What the open app does on its own: the imports and syncs `useForegroundWork`
 * starts while a member keeps Photos open, comes back to it, or sits on a
 * nearly full phone.
 *
 * The hook runs as the app runs it. Around it sit a fake camera roll behind
 * `deviceMedia` and the library's `importQuietly`, the real
 * `readPhoneConditions` over a fake network, disk and battery, and a node whose
 * exchanges record what each was asked to move.
 *
 * `importQuietly` here does what the library's does: one import pass over the
 * media store, at most `FOREGROUND_IMPORT_LIMIT` assets, the oldest first. A fix
 * that changes how the library imports changes this fake with it.
 */
import { act, renderHook } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";
import type { MobileNode } from "../src/node";
import { fakeNoticeCloud, type FakeNoticeCloud } from "../__tests__/helpers/fake-notice-cloud";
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

/** Android's network callbacks that the app registered. */
let mockNetworkListeners: Set<(event: unknown) => void>;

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
  onNetworkChange: (listener: (event: unknown) => void) => {
    mockNetworkListeners.add(listener);
    return { remove: () => mockNetworkListeners.delete(listener) };
  },
}));

jest.mock("../src/work/background-task", () => ({
  registerBackgroundWork: async () => undefined,
}));
jest.mock("../src/work/phone-conditions", () => ({
  readRealConditions: (event?: unknown) =>
    jest.requireActual("../src/work/device-state").readPhoneConditions(
      {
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
      },
      event,
    ),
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
    retryMissingFiles: () => undefined,
    noteMemberHere: () => undefined,
    sweepNullModified: async () => undefined,
  } as unknown as LibraryState;
}

/** What each exchange the node ran was asked to move, and on which channel. */
let syncs: { channel: "drive" | "photos"; trigger?: string; downloadFiles: boolean }[];
/** Holds Drive's exchanges open, as a long download does. */
let download: Promise<void> | null;
/** Whether the phone uploads, and what holds the upload of a tap open. */
let uploading: boolean;
let upload: Promise<void> | null;
/** Stops the upload of a tap. */
let uploadSignal: AbortSignal | undefined;
/** How many rows each exchange brings. */
let applied: number;
/** What Drive's exchanges report besides, such as a stall. */
let driveOutcome: { complete?: boolean; stalled?: boolean };

/** A ready node: signed in to a cloud, which may offer change notices, or importing without signing in. */
function readyNode(options: { signedIn: boolean; notices?: FakeNoticeCloud }): NodeState {
  const uploads = {
    stats: () => ({ state: uploading ? "running" : "stopped" }),
    start: async () => {
      uploading = true;
    },
    stop: () => {
      uploading = false;
    },
    onChange: () => () => undefined,
    drain: async (opts?: { signal?: AbortSignal }) => {
      uploadSignal = opts?.signal;
      await upload;
    },
  };
  const exchange =
    (channel: "drive" | "photos") =>
    async (opts: { trigger?: string; downloadFiles?: boolean } = {}) => {
      syncs.push({ channel, trigger: opts.trigger, downloadFiles: opts.downloadFiles !== false });
      if (channel === "drive") await download;
      const outcome = channel === "drive" ? driveOutcome : {};
      return { rounds: 1, applied, shipped: 0, elided: 0, complete: true, stalled: false, ...outcome };
    };
  const node = {
    engine: options.signedIn ? {} : null,
    uploads: options.signedIn ? uploads : null,
    importGate: () => "open",
    importWithoutPull: () => undefined,
    syncDrive: exchange("drive"),
    syncPhotos: exchange("photos"),
    onChannelEnd: () => () => undefined,
    owesChange: () => false,
    notices: options.notices?.cloud ?? null,
  } as unknown as MobileNode;
  return {
    status: "ready",
    node,
    identity: { nodeId: "phone-a", created: false },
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
  act(() => {
    for (const listener of [...appStateListeners]) listener(state);
  });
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
  download = null;
  uploading = false;
  upload = null;
  uploadSignal = undefined;
  applied = 0;
  driveOutcome = {};
  mockNetworkListeners = new Set();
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

      // Drive's channel carries the previews; Photos' own carries no files.
      const drive = syncs.filter((sync) => sync.channel === "drive");
      expect(drive.length).toBeGreaterThan(0);
      // The trigger of each exchange that downloads files.
      expect(drive.filter((sync) => sync.downloadFiles).map((sync) => sync.trigger)).toEqual([]);
    },
  );
});

/** One signed-in node and one library for a whole test, however often the hook renders. */
let onlyNode: NodeState;
let quietLibrary: LibraryState;
beforeEach(() => {
  onlyNode = readyNode({ signedIn: true });
  quietLibrary = fakeLibrary();
});

describe("a member who returns to Photos on a signed-in phone", () => {
  it("gets the changes made meanwhile, after 30 seconds as after an hour (PHOTOS-MOBSYNC-435)", async () => {
    const node = readyNode({ signedIn: true });
    const reload = jest.fn(async () => undefined);
    const library = { ...fakeLibrary(), reload };
    renderHook(() => useForegroundWork(node, library, storage));
    await advance(2_000);

    for (const away of [30_000, 60 * 60_000]) {
      switchApp("background");
      await advance(1_000);
      syncs = [];
      await advance(away - 1_000);
      // Nothing runs while the member uses another app.
      expect(syncs).toEqual([]);
      reload.mockClear();

      switchApp("active");
      await advance(1_000);

      expect(syncs[0]).toEqual({ channel: "drive", trigger: "open", downloadFiles: true });
      expect(syncs).toContainEqual({ channel: "photos", trigger: "open", downloadFiles: true });
      // The grid reads what the exchange brought.
      expect(reload).toHaveBeenCalled();
    }
  });

  it("asks for rows alone on mobile data", async () => {
    mockConditions.network = "CELLULAR";
    renderHook(() => useForegroundWork(onlyNode, quietLibrary, storage));
    await advance(2_000);
    switchApp("background");
    await advance(5_000);
    syncs = [];
    switchApp("active");
    await advance(1_000);
    expect(syncs).toEqual([
      { channel: "drive", trigger: "open", downloadFiles: false },
      { channel: "photos", trigger: "open", downloadFiles: false },
    ]);
  });
});

describe("the open app's syncs", () => {
  it("end while Photos is in the background, with the uploads and the network listener", async () => {
    const { unmount } = renderHook(() => useForegroundWork(onlyNode, quietLibrary, storage));
    await advance(2_000);
    expect(mockNetworkListeners.size).toBe(1);
    expect(uploading).toBe(true);

    switchApp("background");
    expect(mockNetworkListeners.size).toBe(0);
    expect(uploading).toBe(false);
    syncs = [];
    await advance(5 * 60_000);
    expect(syncs).toEqual([]);

    switchApp("active");
    expect(mockNetworkListeners.size).toBe(1);
    unmount();
    expect(mockNetworkListeners.size).toBe(0);
  });

  it("let the grid try its missing previews again on a return, and not on a timer", async () => {
    const retryMissingFiles = jest.fn();
    const library = { ...quietLibrary, retryMissingFiles };
    renderHook(() => useForegroundWork(onlyNode, library, storage));
    await advance(2_000);
    retryMissingFiles.mockClear();
    syncs = [];
    await advance(5 * 60_000);
    expect(syncs.map((sync) => sync.trigger)).toContain("timer");
    expect(retryMissingFiles).not.toHaveBeenCalled();

    switchApp("background");
    switchApp("active");
    expect(retryMissingFiles).toHaveBeenCalledTimes(1);
  });

  it("follow a network event at once", async () => {
    renderHook(() => useForegroundWork(onlyNode, quietLibrary, storage));
    await advance(2_000);
    syncs = [];
    mockConditions.network = "CELLULAR";
    for (const listener of mockNetworkListeners) {
      listener({ type: "CELLULAR", isConnected: true, isInternetReachable: true });
    }
    await advance(1_000);
    expect(syncs.map((sync) => `${sync.channel} ${sync.trigger} ${sync.downloadFiles}`)).toEqual([
      "drive network false",
      "photos network false",
    ]);
    expect(uploading).toBe(false);
  });

  it("belong to one node: another node gets its own, and the first one's end", async () => {
    const { rerender } = renderHook(({ node }: { node: NodeState }) => useForegroundWork(node, quietLibrary, storage), {
      initialProps: { node: onlyNode },
    });
    await advance(2_000);
    rerender({ node: readyNode({ signedIn: false }) });
    syncs = [];
    await advance(2 * 60_000);
    expect(syncs).toEqual([]);
    expect(mockNetworkListeners.size).toBe(0);
  });

  it("follow an import on mobile data without waiting for the repairs after it", async () => {
    mockConditions.network = "CELLULAR";
    mockRoll.waiting = 1;
    const library = { ...quietLibrary, backfillExif: () => new Promise<boolean>(() => undefined) };
    renderHook(() => useForegroundWork(onlyNode, library, storage));
    await advance(2_000);
    expect(mockRoll.imported).toBe(1);
    expect(syncs).toContainEqual({ channel: "drive", trigger: "after-import", downloadFiles: false });
  });
});

describe("an open Photos on a cloud that offers change notices", () => {
  const originalWebSocket = globalThis.WebSocket;
  let cloud: FakeNoticeCloud;
  beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    cloud = fakeNoticeCloud();
    globalThis.WebSocket = function () {
      return cloud.createSocket();
    } as unknown as typeof WebSocket;
  });
  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
  });
  /**
   * Long enough for the connection's random start, up to ten seconds, and its
   * first catch-up. Each answer on the way costs up to a second of `advance`.
   */
  const CONNECTED_MS = 25_000;

  it("asks as soon as a notice arrives, and on no timer", async () => {
    const node = readyNode({ signedIn: true, notices: cloud });
    renderHook(() => useForegroundWork(node, quietLibrary, storage));
    await advance(CONNECTED_MS);
    syncs = [];
    await advance(5 * 60_000);
    expect(syncs).toEqual([]);

    cloud.publish("photos", "rows");
    await advance(1_000);
    expect(syncs).toEqual([{ channel: "photos", trigger: "notice", downloadFiles: true }]);
  });

  it.each([
    ["starkeep-drive", "WIFI"],
    ["starkeep-drive", "CELLULAR"],
    ["photos", "WIFI"],
    ["photos", "CELLULAR"],
  ] as const)("reads the library again once a notice on %s brought rows on %s", async (channel, type) => {
    mockConditions.network = type;
    const reload = jest.fn(async () => undefined);
    const node = readyNode({ signedIn: true, notices: cloud });
    const library = { ...quietLibrary, reload };
    renderHook(() => useForegroundWork(node, library, storage));
    await advance(CONNECTED_MS);
    reload.mockClear();
    applied = 1;
    cloud.publish(channel, "rows");
    await advance(1_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("lets the grid try its missing previews again after a notice of a file", async () => {
    const retryMissingFiles = jest.fn();
    const node = readyNode({ signedIn: true, notices: cloud });
    const library = { ...quietLibrary, retryMissingFiles };
    renderHook(() => useForegroundWork(node, library, storage));
    await advance(CONNECTED_MS);
    retryMissingFiles.mockClear();
    cloud.publish("starkeep-drive", "bytes");
    await advance(1_000);
    expect(retryMissingFiles).toHaveBeenCalledTimes(1);
  });

  it("holds no connection in the background, and one again after a return (PHOTOS-MOBSYNC-432)", async () => {
    const node = readyNode({ signedIn: true, notices: cloud });
    const { unmount } = renderHook(() => useForegroundWork(node, quietLibrary, storage));
    await advance(CONNECTED_MS);
    expect(cloud.open()).toBe(1);

    switchApp("background");
    expect(cloud.open()).toBe(0);
    const tickets = cloud.asked.tickets.length;
    await advance(60 * 60_000);
    expect(cloud.asked.tickets).toHaveLength(tickets);

    switchApp("active");
    await advance(CONNECTED_MS);
    expect(cloud.open()).toBe(1);
    unmount();
    expect(cloud.open()).toBe(0);
  });

  it("closes the connection of a sign-in that ended, and opens one for the next", async () => {
    const { rerender } = renderHook(({ node }: { node: NodeState }) => useForegroundWork(node, quietLibrary, storage), {
      initialProps: { node: readyNode({ signedIn: true, notices: cloud }) },
    });
    await advance(CONNECTED_MS);
    rerender({ node: readyNode({ signedIn: false }) });
    expect(cloud.open()).toBe(0);
    await advance(CONNECTED_MS);
    expect(cloud.accepted()).toBe(1);

    rerender({ node: readyNode({ signedIn: true, notices: cloud }) });
    await advance(CONNECTED_MS);
    expect([cloud.open(), cloud.accepted()]).toEqual([1, 2]);
    expect(cloud.asked.tickets).toHaveLength(2);
  });
});

describe("a pull down while a long download runs", () => {
  it("imports the new photos", async () => {
    download = new Promise(() => undefined);
    const { result } = renderHook(() => useForegroundWork(onlyNode, quietLibrary, storage));
    await advance(2_000);
    expect(result.current.syncing).toBe(true);
    mockRoll.waiting = 3;
    await act(() => result.current.catchUpNow());
    expect(mockRoll.waiting).toBe(0);
  });
});

describe("a pull down", () => {
  it("asks for changes at once, before the import ends", async () => {
    let imported!: () => void;
    let importing: Promise<void> | null = null;
    const library = {
      ...quietLibrary,
      importQuietly: async () => {
        await importing;
        return null;
      },
    };
    const { result } = renderHook(() => useForegroundWork(onlyNode, library, storage));
    await advance(2_000);
    syncs = [];
    importing = new Promise((resolve) => (imported = resolve));
    act(() => void result.current.catchUpNow());
    await advance(1_000);
    expect(syncs[0]).toEqual({ channel: "drive", trigger: "open", downloadFiles: true });
    await act(async () => imported());
  });
});

describe("the message of a sync that the member interrupted", () => {
  it("goes away once a sync on mobile data brought the changes (PHOTOS-MOB-452)", async () => {
    let downloaded!: () => void;
    download = new Promise((resolve) => (downloaded = resolve));
    const { result } = renderHook(() => useForegroundWork(onlyNode, quietLibrary, storage));
    await advance(2_000);
    switchApp("background");
    download = null;
    await act(async () => downloaded());
    expect(result.current.syncError).toMatch(/^Sync paused/);

    mockConditions.network = "CELLULAR";
    switchApp("active");
    await advance(2_000);
    expect(syncs.at(-1)).toMatchObject({ trigger: "open", downloadFiles: false });
    expect(result.current.syncError).toBeNull();
  });

  it("stays after a sync on mobile data when the files could not transfer on Wi-Fi (PHOTOS-MOB-454)", async () => {
    driveOutcome = { complete: false, stalled: true };
    const { result } = renderHook(() => useForegroundWork(onlyNode, quietLibrary, storage));
    await advance(2_000);
    expect(result.current.syncError).toMatch(/^Sync stopped making progress/);

    driveOutcome = {};
    switchApp("background");
    mockConditions.network = "CELLULAR";
    switchApp("active");
    await advance(2_000);
    expect(syncs.at(-1)).toMatchObject({ trigger: "open", downloadFiles: false });
    expect(result.current.syncError).toMatch(/^Sync stopped making progress/);
  });

  it.each([
    ["a sync on Wi-Fi", "wifi"],
    ["a tap on mobile data", "tap"],
  ] as const)("goes away once %s moved the files after a stall", async (_case, how) => {
    driveOutcome = { complete: false, stalled: true };
    const { result } = renderHook(() => useForegroundWork(onlyNode, quietLibrary, storage));
    await advance(2_000);
    driveOutcome = {};
    switchApp("background");
    mockConditions.network = "CELLULAR";
    switchApp("active");
    await advance(2_000);
    expect(result.current.syncError).toMatch(/^Sync stopped making progress/);

    syncs = [];
    if (how === "wifi") {
      mockConditions.network = "WIFI";
      act(() => {
        for (const listener of mockNetworkListeners) {
          listener({ type: "WIFI", isConnected: true, isInternetReachable: true });
        }
      });
    } else {
      act(() => result.current.syncNow());
    }
    await advance(2_000);
    expect(syncs.find((sync) => sync.channel === "drive")).toMatchObject({ downloadFiles: true });
    expect(result.current.syncError).toBeNull();
  });
});

describe("a phone that leaves Wi-Fi while files download", () => {
  it("reads no message about a paused sync, and gets the files after its return to Wi-Fi", async () => {
    const network = (type: "WIFI" | "CELLULAR") => {
      mockConditions.network = type;
      act(() => {
        for (const listener of mockNetworkListeners) {
          listener({ type, isConnected: true, isInternetReachable: true });
        }
      });
    };
    let downloaded!: () => void;
    download = new Promise((resolve) => (downloaded = resolve));
    const { result } = renderHook(() => useForegroundWork(onlyNode, quietLibrary, storage));
    await advance(2_000);
    expect(result.current.syncing).toBe(true);
    syncs = [];

    network("CELLULAR");
    await advance(1_000);
    download = null;
    await act(async () => downloaded());
    await advance(1_000);
    expect(result.current.syncing).toBe(false);
    expect(result.current.syncError).toBeNull();
    expect(syncs).toEqual([
      { channel: "drive", trigger: "network", downloadFiles: false },
      { channel: "photos", trigger: "network", downloadFiles: false },
    ]);

    syncs = [];
    network("WIFI");
    await advance(1_000);
    expect(syncs[0]).toEqual({ channel: "drive", trigger: "network", downloadFiles: true });
    expect(result.current.syncError).toBeNull();
  });

  it("reads no error either when the loss of Wi-Fi ended the sync's request", async () => {
    let lost!: (err: Error) => void;
    download = new Promise((_, reject) => (lost = reject));
    const { result } = renderHook(() => useForegroundWork(onlyNode, quietLibrary, storage));
    await advance(2_000);
    mockConditions.network = "CELLULAR";
    act(() => {
      for (const listener of mockNetworkListeners) {
        listener({ type: "CELLULAR", isConnected: true, isInternetReachable: true });
      }
    });
    await advance(1_000);
    download = null;
    await act(async () => lost(new Error("Software caused connection abort")));
    await advance(1_000);
    expect(result.current.syncing).toBe(false);
    expect(result.current.syncError).toBeNull();
  });
});

describe("a tap on Sync now", () => {
  it("on mobile data reads as syncing until the files have gone up, while other changes keep arriving", async () => {
    mockConditions.network = "CELLULAR";
    let sent!: () => void;
    upload = new Promise((resolve) => (sent = resolve));
    const { result } = renderHook(() => useForegroundWork(onlyNode, quietLibrary, storage));
    await advance(2_000);
    expect(result.current.syncing).toBe(false);
    syncs = [];

    act(() => result.current.syncNow());
    expect(result.current.syncing).toBe(true);
    await advance(61_000);
    expect(result.current.syncing).toBe(true);
    expect(syncs.map((sync) => `${sync.channel} ${sync.trigger} ${sync.downloadFiles}`)).toEqual([
      "drive button true",
      "photos button true",
      "drive timer false",
      "photos timer false",
      "drive timer false",
      "photos timer false",
    ]);

    await act(async () => sent());
    expect(result.current.syncing).toBe(false);
  });

  it("stops sending the files when the member leaves Photos", async () => {
    mockConditions.network = "CELLULAR";
    upload = new Promise(() => undefined);
    const { result } = renderHook(() => useForegroundWork(onlyNode, quietLibrary, storage));
    await advance(2_000);
    act(() => result.current.syncNow());
    await advance(1_000);
    expect(uploadSignal?.aborted).toBe(false);
    switchApp("background");
    expect(uploadSignal?.aborted).toBe(true);
  });

  it("sends no file over mobile data when the tap came on Wi-Fi", async () => {
    let downloaded!: () => void;
    upload = new Promise(() => undefined);
    const { result } = renderHook(() => useForegroundWork(onlyNode, quietLibrary, storage));
    await advance(2_000);
    download = new Promise((resolve) => (downloaded = resolve));
    act(() => result.current.syncNow());
    await advance(1_000);

    mockConditions.network = "CELLULAR";
    act(() => {
      for (const listener of mockNetworkListeners) {
        listener({ type: "CELLULAR", isConnected: true, isInternetReachable: true });
      }
    });
    await advance(1_000);
    expect(uploading).toBe(false);
    download = null;
    await act(async () => downloaded());
    await advance(1_000);
    // The files that wait would keep it true.
    expect(result.current.syncing).toBe(false);
  });
});
