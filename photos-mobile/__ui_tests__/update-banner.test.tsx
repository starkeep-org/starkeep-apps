/**
 * What Photos shows while the phone and the cloud run different sync versions
 * (STA-295): the "Update required" strip, and the same sentence in Settings.
 *
 * The screen runs over the real `useForegroundWork` and the real version gate,
 * with the cloud's `/health` as the edge. `__tests__/sync-version.test.ts`
 * covers what the node holds back meanwhile.
 */
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AppState, Dimensions, type AppStateStatus } from "react-native";
import { Image } from "expo-image";
import { REAL_TIMERS } from "../src/deadline";
import { HomeScreen } from "../src/ui/HomeScreen";
import { createVersionGate, type VersionGate } from "../src/work/version-gate";
import { libraryItem, photoRecord } from "./fixtures";

/** What the phone's parts answer. Named `mock…` so the hoisted factories may read it. */
let mockNode: unknown;
let mockSignedIn = true;
let mockItems: ReturnType<typeof libraryItem>[] = [];
/** The camera roll's photos that the grid does not show yet. */
let mockTaken: ReturnType<typeof libraryItem>[] = [];
/** Blocks the import, as a long one does. */
let mockImporting: Promise<void> | null = null;

jest.mock("../src/platform", () => ({
  deviceMedia: {
    getPermissions: async () => ({ granted: true, canAskAgain: true }),
    requestPermissions: async () => ({ granted: true, canAskAgain: true }),
    onChange: () => ({ remove: () => undefined }),
  },
  mediaLocationGranted: () => true,
  onNetworkChange: () => ({ remove: () => undefined }),
}));
jest.mock("../src/work/background-task", () => ({
  registerBackgroundWork: async () => undefined,
}));
jest.mock("../src/work/phone-conditions", () => ({
  readRealConditions: async () => ({
    device: { hasNetwork: true, isUnmetered: true, isCharging: true, isStorageLow: false, batteryLevel: 1 },
    networkKey: "WIFI",
  }),
}));
jest.mock("../src/auth/session", () => ({ onSessionRejected: () => () => undefined }));
jest.mock("../src/ui/use-library", () => {
  const { useMemo, useState } = jest.requireActual("react");
  return {
    useNode: () => {
      const state = useMemo(
        () => ({
          status: "ready",
          node: mockNode,
          identity: {},
          clock: {},
          connection: mockSignedIn ? { baseUrl: "https://photos.example", email: "member@example.com" } : null,
        }),
        // A sign-in or a sign-out opens another node.
        [mockNode, mockSignedIn],
      );
      return { state, reopen: async () => undefined };
    },
    useLibrary: () => {
      const [, redraw] = useState(0);
      const done = async () => true;
      const library = useMemo(
        () => ({
          loading: false,
          loaded: true,
          loadingMore: false,
          hasMore: false,
          loadMoreError: null,
          error: null,
          reload: async () => undefined,
          loadMore: async () => undefined,
          importQuietly: async () => {
            await mockImporting;
            mockItems = [...mockItems, ...mockTaken];
            mockTaken = [];
            redraw((n: number) => n + 1);
          },
          backfillDurations: done,
          backfillExif: done,
          backfillPosters: done,
          backfillThumbHashes: done,
          deriveRenditions: done,
          retryMissingFiles: () => undefined,
          noteMemberHere: () => undefined,
          sweepNullModified: async () => undefined,
        }),
        [],
      );
      return { ...library, items: mockItems };
    },
    useStorage: () => ({ report: null, error: null, refresh: () => undefined, ceilings: null }),
  };
});
jest.mock("../src/ui/use-albums", () => ({ useAlbums: () => ({ cards: [], loaded: true }) }));
jest.mock("../src/ui/use-links", () => ({
  useLinks: () => ({ sharedAlbumIds: new Set(), list: null, client: null, refresh: async () => undefined }),
}));
jest.mock("../src/ui/use-share", () => ({ useShare: () => ({ available: false, share: () => undefined }) }));

/** The cloud's sync version, or "upgrading", or "offline". */
let cloud: number | "upgrading" | "offline";
let importGate: "open" | "first-pull";
let appStateListeners: ((state: AppStateStatus) => void)[];

/** A node signed in to the cloud, whose syncs ask the real gate. */
function signedInNode(phoneVersion: number) {
  const gate: VersionGate = createVersionGate({
    url: "https://photos.example/health",
    fetch: (async () => {
      if (cloud === "offline") throw new TypeError("Network request failed");
      // Plain objects: React Native's `Response` under Jest has no static body.
      if (cloud === "upgrading") return { status: 503, json: async () => ({}) };
      return { status: 200, json: async () => ({ syncProtocolVersion: cloud }) };
    }) as unknown as typeof globalThis.fetch,
    version: phoneVersion,
    timers: REAL_TIMERS,
  });
  const exchange = async ({ trigger }: { trigger?: string } = {}) =>
    (await gate.allows({ now: trigger === "button" }))
      ? { rounds: 1, applied: 0, shipped: 0, elided: 0, complete: true, stalled: false }
      : null;
  return {
    engine: {},
    syncVersion: gate,
    uploads: {
      // The node stops the uploads while the gate is closed.
      stats: () => ({
        state: gate.state().open ? "running" : "stopped",
        queued: { fast: { count: 2, bytes: 2_000_000 }, full: { count: 0, bytes: 0 } },
        blocked: { count: 0, bytes: 0 },
      }),
      start: async () => void (await gate.allows()),
      stop: () => undefined,
      onChange: () => () => undefined,
    },
    importGate: () => importGate,
    importWithoutPull: () => undefined,
    syncDrive: exchange,
    syncPhotos: () => exchange(),
    onChannelEnd: () => () => undefined,
    owesChange: () => false,
  };
}

function signedOutNode() {
  return {
    engine: null,
    syncVersion: null,
    uploads: null,
    importGate: () => "open",
    importWithoutPull: () => undefined,
  };
}

function photos(count: number) {
  return Array.from({ length: count }, () => libraryItem(photoRecord()));
}

/** Let time pass, a second at a time, so each timer's promises settle before the next fires. */
async function advance(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 1_000) {
    await act(async () => {
      jest.advanceTimersByTime(Math.min(1_000, left));
    });
  }
}
async function openPhotos() {
  const view = render(<HomeScreen onConnect={jest.fn()} />);
  await advance(2_000);
  return view;
}
async function switchApp(state: AppStateStatus) {
  await act(async () => {
    for (const listener of [...appStateListeners]) listener(state);
  });
}
/** The grid's tiles, one per photo. */
const tiles = () => screen.UNSAFE_queryAllByType(Image).length;

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  cloud = 1;
  importGate = "open";
  mockSignedIn = true;
  mockItems = photos(2);
  mockTaken = [];
  mockImporting = null;
  appStateListeners = [];
  Object.defineProperty(AppState, "currentState", { value: "active", configurable: true, writable: true });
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
const originalWindow = Dimensions.get("window");
afterEach(() => {
  if (originalCurrentState) Object.defineProperty(AppState, "currentState", originalCurrentState);
  Dimensions.set({ window: originalWindow });
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("a phone and a cloud on different sync versions", () => {
  it("show that the cloud needs an update, over every photo and the new ones (PHOTOS-MOBSYNC-053)", async () => {
    mockNode = signedInNode(2);
    mockTaken = photos(1);
    await openPhotos();
    expect(screen.getByText("Update required")).toBeTruthy();
    expect(screen.getByText("The cloud needs an update.")).toBeTruthy();
    expect(tiles()).toBe(3);
  });

  it("show that Photos needs an update, over every photo and the new ones (PHOTOS-MOBSYNC-054)", async () => {
    cloud = 2;
    mockNode = signedInNode(1);
    mockTaken = photos(1);
    await openPhotos();
    expect(screen.getByText("Update required")).toBeTruthy();
    expect(screen.getByText("Update Photos.")).toBeTruthy();
    expect(tiles()).toBe(3);
  });

  it("show nothing once the cloud updates, within two minutes and with Photos left open (PHOTOS-MOBSYNC-055)", async () => {
    mockNode = signedInNode(2);
    await openPhotos();
    expect(screen.getByText("Update required")).toBeTruthy();
    cloud = 2;
    await advance(2 * 60_000);
    expect(screen.queryByText("Update required")).toBeNull();
  });

  it("say the same in Settings after a tap on Sync now (PHOTOS-MOBSYNC-058)", async () => {
    mockNode = signedInNode(2);
    await openPhotos();
    fireEvent.press(screen.getByLabelText("Menu"));
    fireEvent.press(screen.getByText("Settings"));
    // One on the home screen, under Settings, and one in the Sync section.
    expect(screen.getAllByText("The cloud needs an update.")).toHaveLength(2);
    // The phone is on Wi-Fi, so Wi-Fi is not what the files wait for.
    expect(screen.getByText(/^2 files .* to upload$/)).toBeTruthy();
    fireEvent.press(screen.getByText("Sync now"));
    await advance(2_000);
    expect(screen.getByText("Sync now")).toBeTruthy();
    expect(screen.getAllByText("The cloud needs an update.")).toHaveLength(2);
  });

  it("show it before a long import ends", async () => {
    mockNode = signedInNode(2);
    mockImporting = new Promise(() => undefined);
    await openPhotos();
    expect(screen.getByText("Update required")).toBeTruthy();
  });

  it("show it on the Albums tab and in landscape", async () => {
    mockNode = signedInNode(2);
    await openPhotos();
    fireEvent.press(screen.getByLabelText("Albums"));
    expect(screen.getByText("Update required")).toBeTruthy();
    await act(async () => Dimensions.set({ window: { width: 900, height: 400, scale: 2, fontScale: 1 } }));
    expect(screen.queryByLabelText("Menu")).toBeNull();
    expect(screen.getByText("Update required")).toBeTruthy();
  });

  it("show it beside the notice of a library that has not arrived yet", async () => {
    importGate = "first-pull";
    mockNode = signedInNode(2);
    await openPhotos();
    expect(screen.getByText("Update required")).toBeTruthy();
    expect(screen.getByText("Import without waiting")).toBeTruthy();
  });

  it("show it when Photos comes back to the foreground, without waiting for a sync", async () => {
    mockNode = signedInNode(1);
    await openPhotos();
    expect(screen.queryByText("Update required")).toBeNull();
    await switchApp("background");
    cloud = 2;
    mockImporting = new Promise(() => undefined);
    await switchApp("active");
    await advance(1_000);
    expect(screen.getByText("Update Photos.")).toBeTruthy();
  });

  it("show nothing after a sign-out, and show it again after a sign-in", async () => {
    mockNode = signedInNode(2);
    const view = await openPhotos();
    mockSignedIn = false;
    mockNode = signedOutNode();
    view.rerender(<HomeScreen onConnect={jest.fn()} />);
    await advance(2_000);
    expect(screen.queryByText("Update required")).toBeNull();

    mockSignedIn = true;
    mockNode = signedInNode(2);
    view.rerender(<HomeScreen onConnect={jest.fn()} />);
    await advance(2_000);
    expect(screen.getByText("Update required")).toBeTruthy();
  });
});

describe("no banner", () => {
  async function showsNone(state: typeof cloud): Promise<void> {
    cloud = state;
    mockNode = signedInNode(1);
    mockTaken = photos(1);
    await openPhotos();
    await advance(90_000);
    expect(screen.queryByText("Update required")).toBeNull();
    expect(tiles()).toBe(3);
  }

  it("shows while the cloud upgrades (PHOTOS-MOBSYNC-056)", () => showsNone("upgrading"));

  it("shows on a phone with no network connection", () => showsNone("offline"));
});

describe("a cloud that has not answered yet", () => {
  it("is the reason that Sync now shows", async () => {
    cloud = "offline";
    mockNode = signedInNode(1);
    await openPhotos();
    fireEvent.press(screen.getByLabelText("Menu"));
    fireEvent.press(screen.getByText("Settings"));
    fireEvent.press(screen.getByText("Sync now"));
    await advance(2_000);
    expect(screen.getByText("Photos cannot reach the cloud.")).toBeTruthy();
    expect(screen.getByText("Sync now")).toBeTruthy();
  });
});
