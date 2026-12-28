/**
 * What Photos tells a member about the phone's own photos and its backup, on
 * the grid and in Settings.
 *
 * The screen runs with its hooks mocked, as in `home-first-run.test.tsx`. The
 * phone's power state comes from a mocked `expo-battery` and from the device
 * state the background work reads, so a notice can take either source.
 */
import { fireEvent, render, screen } from "@testing-library/react-native";
import { HomeScreen } from "../src/ui/HomeScreen";
import type { ForegroundWork } from "../src/ui/use-foreground-work";
import { libraryItem, photoRecord } from "./fixtures";

jest.mock("../src/platform", () => ({}));
jest.mock("../src/auth/session", () => ({ onSessionRejected: () => () => undefined }));

/** Whether Battery Saver is on. Named `mock…` so the hoisted factories may read it. */
let mockBatterySaver = false;

jest.mock("expo-battery", () => ({
  getPowerStateAsync: async () => ({
    batteryLevel: 0.8,
    batteryState: 1,
    lowPowerMode: mockBatterySaver,
  }),
  isLowPowerModeEnabledAsync: async () => mockBatterySaver,
  useLowPowerMode: () => mockBatterySaver,
  usePowerState: () => ({ batteryLevel: 0.8, batteryState: 1, lowPowerMode: mockBatterySaver }),
  addLowPowerModeListener: () => ({ remove: () => undefined }),
  addPowerStateListener: () => ({ remove: () => undefined }),
  BatteryState: { UNKNOWN: 0, UNPLUGGED: 1, CHARGING: 2, FULL: 3 },
}));

jest.mock("../src/work/background-task", () => ({
  registerBackgroundWork: async () => undefined,
}));
jest.mock("../src/work/phone-conditions", () => ({
  readRealDeviceState: async () => ({
    hasNetwork: true,
    isUnmetered: true,
    isCharging: false,
    isStorageLow: false,
    batteryLevel: 0.8,
    isLowPowerMode: mockBatterySaver,
  }),
}));

/** Whether the phone is signed in to a cloud. */
let mockSignedIn = false;
/** The photos the grid shows. */
let mockItems: ReturnType<typeof libraryItem>[] = [];

jest.mock("../src/ui/use-library", () => ({
  useNode: () => ({
    state: {
      status: "ready",
      node: {},
      identity: {},
      clock: {},
      connection: mockSignedIn
        ? { baseUrl: "https://photos.example", email: "member@example.com" }
        : null,
    },
    reopen: async () => undefined,
  }),
  useLibrary: () => ({
    items: mockItems,
    loading: false,
    loaded: true,
    loadingMore: false,
    hasMore: false,
    loadMoreError: null,
    error: null,
    reload: async () => undefined,
    loadMore: async () => undefined,
  }),
  useStorage: () => ({ report: null, error: null, refresh: () => undefined, ceilings: null }),
}));
jest.mock("../src/ui/use-albums", () => ({ useAlbums: () => ({ cards: [], loaded: true }) }));
jest.mock("../src/ui/use-links", () => ({
  useLinks: () => ({
    sharedAlbumIds: new Set(),
    list: null,
    client: null,
    refresh: async () => undefined,
  }),
}));
jest.mock("../src/ui/use-share", () => ({
  useShare: () => ({ available: false, share: () => undefined }),
}));

let mockWork: ForegroundWork;
jest.mock("../src/ui/use-foreground-work", () => ({ useForegroundWork: () => mockWork }));

function openLibrary(): ForegroundWork {
  return {
    syncing: false,
    syncError: null,
    updateNeeded: null,
    uploads: null,
    syncNow: jest.fn(),
    signOut: jest.fn(async () => undefined),
    catchUpNow: jest.fn(async () => undefined),
    mediaAccess: "granted",
    requestMediaAccess: jest.fn(async () => undefined),
    importGate: "open",
    importWithoutPull: jest.fn(),
  };
}

/** Open Settings from the grid's menu, and check that it opened. */
function openSettings(): void {
  fireEvent.press(screen.getByLabelText("Menu"));
  fireEvent.press(screen.getByText("Settings"));
  expect(screen.getByText("Storage")).toBeTruthy();
}

beforeEach(() => {
  mockBatterySaver = false;
  mockSignedIn = false;
  mockItems = [];
  mockWork = openLibrary();
});

describe("a phone that holds years of photos, after its first import", () => {
  // STA-216: Photos brings in only the last 14 days, and offers no way to add
  // older photos.
  it.failing("offers a way to add the photos older than two weeks (PHOTOS-MOBSYNC-003)", () => {
    mockItems = [libraryItem(photoRecord()), libraryItem(photoRecord())];
    render(<HomeScreen onConnect={jest.fn()} />);
    const onTheGrid = screen.queryAllByText(/\b(older|earlier)\b/i).length;
    openSettings();
    const inSettings = screen.queryAllByText(/\b(older|earlier)\b/i).length;

    expect({ onTheGrid, inSettings }).not.toEqual({ onTheGrid: 0, inSettings: 0 });
  });
});

describe("a signed-in phone in Battery Saver", () => {
  // STA-222: nothing in Photos mentions Battery Saver.
  it.failing(
    "says in Settings that photos taken while Photos is closed wait until Battery Saver is off (PHOTOS-MOBSYNC-023)",
    async () => {
      mockBatterySaver = true;
      mockSignedIn = true;
      render(<HomeScreen onConnect={jest.fn()} />);
      openSettings();
      expect(screen.getByText("Sync now")).toBeTruthy();

      expect(await screen.findByText(/Battery Saver/i)).toBeTruthy();
    },
  );
});
