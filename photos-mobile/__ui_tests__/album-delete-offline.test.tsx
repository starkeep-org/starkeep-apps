/**
 * Deleting a shared album on the phone: with no network connection, and with
 * one.
 *
 * The screen runs with the library, the foreground work and sharing mocked, as
 * in `photos-notices.test.tsx`. The albums and the links run through the real
 * `useAlbums` and `useLinks`, over an album store in memory and a fake cloud
 * that answers the link calls (`fake-link-cloud.ts`).
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert, AppState, type AlertButton, type AppStateStatus } from "react-native";
import { HomeScreen } from "../src/ui/HomeScreen";
import type { AlbumStore, AlbumSummary } from "../src/photos/albums";
import type { ForegroundWork } from "../src/ui/use-foreground-work";
// Named `mock…` for the hoisted factories.
import { cloud as mockCloud } from "./fake-link-cloud";

const BEACH = "4de58a3c4d2a33014de58a3c4d2a3301";
const FOREST = "0f0e57a3c4d2a33014de58a3c4d2a330";

/** The phone's network as `expo-network` reports it, from the fake cloud's connection. */
function mockNetworkState() {
  return mockCloud.connection !== "offline"
    ? { type: "WIFI", isConnected: true, isInternetReachable: true }
    : { type: "NONE", isConnected: false, isInternetReachable: false };
}

/** Whatever in Photos listens for the network to change. */
const mockNetworkListeners = new Set<(state: ReturnType<typeof mockNetworkState>) => void>();

jest.mock("expo-network/build/ExpoNetwork", () => ({
  __esModule: true,
  default: {
    getNetworkStateAsync: async () => mockNetworkState(),
    addListener: (
      _event: string,
      listener: (state: ReturnType<typeof mockNetworkState>) => void,
    ) => {
      mockNetworkListeners.add(listener);
      return { remove: () => mockNetworkListeners.delete(listener) };
    },
    removeAllListeners: () => mockNetworkListeners.clear(),
  },
}));

/** Whatever in Photos listens for the app to come back to the foreground. */
let appStateListeners: ((state: AppStateStatus) => void)[] = [];

/** The phone reaches the cloud again: the network says so, and Photos comes back to the foreground. */
async function reconnect() {
  mockCloud.connection = "good";
  await act(async () => {
    for (const listener of [...mockNetworkListeners]) listener(mockNetworkState());
  });
  await act(async () => {
    for (const listener of [...appStateListeners]) listener("background");
    for (const listener of [...appStateListeners]) listener("active");
  });
  await settle();
}

jest.mock("../src/platform", () => require("./fake-link-cloud").platform);
jest.mock("../src/auth/session", () => ({ onSessionRejected: () => () => undefined }));

/** The phone's albums, in memory. Named `mock…` for the hoisted factory. */
const mockAlbums = new Map<string, AlbumSummary>();

const mockStore: AlbumStore = {
  list: async () => [...mockAlbums.values()],
  get: async (albumId) => mockAlbums.get(albumId) ?? null,
  members: async () => [],
  create: jest.fn(),
  rename: jest.fn(),
  setCover: jest.fn(),
  add: jest.fn(),
  remove: jest.fn(),
  delete: async (albumId) => {
    mockAlbums.delete(albumId);
  },
  albumsOf: async () => [],
};

jest.mock("../src/ui/use-library", () => {
  const library = {
    items: [],
    loading: false,
    loaded: true,
    loadingMore: false,
    hasMore: false,
    loadMoreError: null,
    error: null,
    reload: async () => undefined,
    loadMore: async () => undefined,
    resolveItems: async () => [],
  };
  const state = {
    status: "ready",
    // A getter: this factory runs before the store above is defined.
    node: {
      get albums() {
        return mockStore;
      },
      sync: async () => undefined,
    },
    identity: {},
    clock: {},
    connection: { baseUrl: "https://cloud.example", email: "member@example.com" },
  };
  return {
    useNode: () => ({ state, reopen: async () => undefined }),
    useLibrary: () => library,
    useStorage: () => ({ report: null, error: null, refresh: () => undefined, ceilings: null }),
  };
});
jest.mock("../src/ui/use-share", () => ({
  useShare: () => ({ available: false, share: () => undefined }),
}));

const mockWork: ForegroundWork = {
  syncing: false,
  syncError: null,
  updateNeeded: null,
  uploads: null,
  syncNow: jest.fn(),
  catchUpNow: jest.fn(async () => undefined),
  mediaAccess: "granted",
  requestMediaAccess: jest.fn(async () => undefined),
  importGate: "open",
  importWithoutPull: jest.fn(),
};
jest.mock("../src/ui/use-foreground-work", () => ({ useForegroundWork: () => mockWork }));

async function settle() {
  for (let round = 0; round < 5; round += 1) await act(async () => undefined);
}

/** What Photos asked and told the member in dialogs, as "title: text". */
let said: string[];
/** What the member presses when Photos asks "Delete anyway?". Null leaves the question open. */
let anyway: "Keep album" | "Delete album" | null;
/** Press a button of the open question "Delete anyway?". */
let press: (button: string) => void;

/** The member deletes the album "Beach" from its menu. */
async function deleteBeach() {
  fireEvent.press(screen.getByLabelText("Albums"));
  await settle();
  fireEvent.press(screen.getByText("Beach"));
  await settle();
  fireEvent.press(screen.getByLabelText("Album options"));
  fireEvent.press(screen.getByText("Delete album"));
  await settle();
}

beforeEach(() => {
  mockAlbums.clear();
  mockAlbums.set(BEACH, {
    id: BEACH,
    title: "Beach",
    coverRecordId: null,
    createdAtMs: 0,
    memberCount: 0,
    cover: null,
    lastModifiedMs: 0,
  });
  mockCloud.reset();
  mockNetworkListeners.clear();
  appStateListeners = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation((type, listener) => {
    const onChange = listener as (state: AppStateStatus) => void;
    if (type === "change") appStateListeners.push(onChange);
    return {
      remove: () => {
        appStateListeners = appStateListeners.filter((l) => l !== onChange);
      },
    } as ReturnType<typeof AppState.addEventListener>;
  });
  said = [];
  anyway = "Keep album";
  // The member confirms "Delete album".
  jest.spyOn(Alert, "alert").mockImplementation((title, message, buttons?: AlertButton[]) => {
    said.push(`${title}: ${message}`);
    if (title === "Delete album") buttons?.find((button) => button.text === "Delete")?.onPress?.();
    if (title === "Delete anyway?") {
      press = (text) => buttons!.find((button) => button.text === text)!.onPress?.();
      if (anyway) press(anyway);
    }
  });
});
afterEach(() => jest.restoreAllMocks());

describe("a shared album deleted on a phone with no network connection", () => {
  it.failing(
    "stops the album's link once the phone reaches the cloud again (PHOTOS-MOB-112)",
    async () => {
      // Fails as expected, STA-266: Photos deletes the album and never stops its link.
      mockCloud.addAlbumLink(BEACH);
      mockCloud.connection = "offline";
      const first = render(<HomeScreen onConnect={jest.fn()} />);
      await settle();

      await deleteBeach();

      // The Albums tab no longer lists "Beach".
      expect(screen.getByLabelText("Albums")).toBeTruthy();
      expect(screen.queryByText("Beach")).toBeNull();

      // The phone reaches the cloud again, and later the member opens Photos
      // afresh. A fix may stop the link at either moment.
      await reconnect();
      first.unmount();
      render(<HomeScreen onConnect={jest.fn()} />);

      await waitFor(() => expect(mockCloud.linksTo(BEACH)).toEqual([]));
    },
    // On a slow machine the first render alone can pass Jest's 5 seconds. The
    // timeout would count as the expected failure, and this test would run on
    // into the next one.
    30_000,
  );
});

const ASKS_ABOUT_THE_LINK =
  'Delete album: Delete the album "Beach"? The photos stay in your library. Its public link stops working too.';

const ASKS_ANYWAY = 'Delete anyway?: A public link to "Beach" may stay live.';

describe("a shared album deleted on a phone that can reach the cloud", () => {
  it("warns about a link made on another device since Photos opened, and stops it (PHOTOS-MOB-137)", async () => {
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();
    mockCloud.addAlbumLink(BEACH);

    await deleteBeach();

    expect(mockCloud.linksTo(BEACH)).toEqual([]);
    expect(said).toEqual([ASKS_ABOUT_THE_LINK]);
    expect(mockAlbums.has(BEACH)).toBe(false);
  });

  it("stops both links of an album that got two (PHOTOS-MOB-141)", async () => {
    mockCloud.addAlbumLink(BEACH);
    mockCloud.addAlbumLink(BEACH);
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();

    await deleteBeach();

    expect(mockCloud.linksTo(BEACH)).toEqual([]);
    expect(mockAlbums.has(BEACH)).toBe(false);
  });

  /** The member deletes "Beach" while the cloud gives no list of links. */
  async function deleteWhile(connection: "busy" | "cut") {
    jest.useFakeTimers();
    try {
      mockCloud.addAlbumLink(BEACH);
      mockCloud.connection = connection;
      render(<HomeScreen onConnect={jest.fn()} />);
      await act(async () => jest.advanceTimersByTimeAsync(5_000));
      await deleteBeach();
      // Photos asks the cloud again before it asks the member.
      await act(async () => jest.advanceTimersByTimeAsync(20_000));
    } finally {
      jest.useRealTimers();
    }
  }

  it("asks whether to delete while the cloud is busy, and keeps the album on no (PHOTOS-MOB-138)", async () => {
    await deleteWhile("busy");

    expect(said.slice(1)).toEqual([ASKS_ANYWAY]);
    expect(mockAlbums.has(BEACH)).toBe(true);
    expect(mockCloud.linksTo(BEACH)).toHaveLength(1);
    expect(mockCloud.requests).not.toContain("DELETE");
  });

  it("deletes the album on yes while the cloud is busy (PHOTOS-MOB-138)", async () => {
    anyway = "Delete album";
    await deleteWhile("busy");

    expect(said.slice(1)).toEqual([ASKS_ANYWAY]);
    expect(mockAlbums.has(BEACH)).toBe(false);
    // The Albums tab shows again, without "Beach".
    expect(screen.queryByLabelText("Album options")).toBeNull();
    expect(screen.queryByText("Beach")).toBeNull();
  });

  it("keeps the album and its link on Keep album when the cloud's answer breaks off (PHOTOS-MOB-380)", async () => {
    await deleteWhile("cut");

    expect(said.slice(1)).toEqual([ASKS_ANYWAY]);
    expect(mockAlbums.has(BEACH)).toBe(true);
    expect(mockCloud.linksTo(BEACH)).toHaveLength(1);
    expect(mockCloud.requests).not.toContain("DELETE");
  });

  it("deletes the album on Delete album when the cloud's answer breaks off (PHOTOS-MOB-380)", async () => {
    anyway = "Delete album";
    await deleteWhile("cut");

    expect(said.slice(1)).toEqual([ASKS_ANYWAY]);
    expect(mockAlbums.has(BEACH)).toBe(false);
    // The Albums tab shows again, without "Beach".
    expect(screen.queryByLabelText("Album options")).toBeNull();
    expect(screen.queryByText("Beach")).toBeNull();
  });

  it("asks the same when the cloud refuses to list the links", async () => {
    mockCloud.connection = "refused";
    anyway = "Delete album";
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();

    await deleteBeach();

    expect(said.slice(1)).toEqual([ASKS_ANYWAY]);
    expect(mockAlbums.has(BEACH)).toBe(false);
  });

  it("tries every link again after yes, although one of them fails", async () => {
    const links = [mockCloud.addAlbumLink(BEACH), mockCloud.addAlbumLink(BEACH)];
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();
    mockCloud.refusesToStop = links[0]!.id;
    anyway = "Delete album";

    await deleteBeach();

    expect(said).toEqual([ASKS_ABOUT_THE_LINK, ASKS_ANYWAY]);
    expect(mockAlbums.has(BEACH)).toBe(false);
    expect(mockCloud.linksTo(BEACH).map((link) => link.id)).toEqual([links[0]!.id]);
  });

  it("leaves the other links alone when one fails to stop and the member says no", async () => {
    const links = [mockCloud.addAlbumLink(BEACH), mockCloud.addAlbumLink(BEACH)];
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();
    mockCloud.refusesToStop = links[0]!.id;

    await deleteBeach();

    expect(mockAlbums.has(BEACH)).toBe(true);
    expect(mockCloud.linksTo(BEACH)).toHaveLength(2);
  });

  it("asks when the connection drops and Photos knows of a link, and deletes on yes", async () => {
    mockCloud.addAlbumLink(BEACH);
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();
    mockCloud.connection = "offline";

    await deleteBeach();
    expect(mockAlbums.has(BEACH)).toBe(true);
    expect(said).toEqual([ASKS_ABOUT_THE_LINK, ASKS_ANYWAY]);

    anyway = "Delete album";
    fireEvent.press(screen.getByLabelText("Album options"));
    fireEvent.press(screen.getByText("Delete album"));
    await settle();
    expect(mockAlbums.has(BEACH)).toBe(false);
  });

  it("asks once, and deletes nothing before a yes, when the member pressed twice and left the album", async () => {
    mockCloud.addAlbumLink(BEACH);
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();
    mockCloud.refusesToStop = mockCloud.linksTo(BEACH)[0]!.id;
    anyway = null;
    const release = mockCloud.hold("DELETE");
    await deleteBeach();
    // Again in the same view, and again after leaving and coming back.
    fireEvent.press(screen.getByLabelText("Album options"));
    fireEvent.press(screen.getByText("Delete album"));
    await settle();
    fireEvent.press(screen.getByLabelText("Back"));
    await settle();
    await deleteBeach();
    fireEvent.press(screen.getByLabelText("Back"));
    await settle();

    release();
    await settle();
    expect(said.filter((line) => line === ASKS_ANYWAY)).toHaveLength(1);
    expect(mockAlbums.has(BEACH)).toBe(true);

    await act(async () => press("Delete album"));
    await settle();
    expect(mockAlbums.has(BEACH)).toBe(false);
    expect(said.filter((line) => line === ASKS_ANYWAY)).toHaveLength(1);
  });

  it("asks when the connection drops right after Photos learned of the link", async () => {
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();
    // Photos cannot read the links before its question, and reads them once the
    // member confirmed. The connection drops again before the stop.
    mockCloud.addAlbumLink(BEACH);
    mockCloud.connection = "offline";
    const release = mockCloud.hold("DELETE");
    jest.mocked(Alert.alert).mockImplementationOnce((title, message, buttons?: AlertButton[]) => {
      said.push(`${title}: ${message}`);
      mockCloud.connection = "good";
      buttons?.find((button) => button.text === "Delete")?.onPress?.();
    });
    await deleteBeach();
    mockCloud.connection = "offline";
    release();
    await settle();

    expect(mockCloud.linksTo(BEACH)).toHaveLength(1);
    expect(mockAlbums.has(BEACH)).toBe(true);
    expect(said.at(-1)).toBe(ASKS_ANYWAY);
  });

  it("asks when the connection drops right after Photos made the link", async () => {
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();
    fireEvent.press(screen.getByLabelText("Albums"));
    await settle();
    fireEvent.press(screen.getByText("Beach"));
    await settle();
    fireEvent.press(screen.getByLabelText("Album options"));
    fireEvent.press(screen.getByText("Share link…"));
    await settle();
    const makeLink = mockCloud.hold("POST");
    fireEvent.press(screen.getByText("Create link"));
    await settle();
    const readLinks = mockCloud.hold("GET");
    makeLink();
    await settle();
    expect(mockCloud.linksTo(BEACH)).toHaveLength(1);
    mockCloud.connection = "offline";
    readLinks();
    await settle();
    fireEvent(screen.getByText("Links need a connection."), "requestClose");
    await settle();
    fireEvent.press(screen.getByLabelText("Album options"));
    fireEvent.press(screen.getByText("Delete album"));
    await settle();

    expect(mockAlbums.has(BEACH)).toBe(true);
    expect(said).toEqual([ASKS_ABOUT_THE_LINK, ASKS_ANYWAY]);
  });

  it("stops a link whose creation was still on its way (PHOTOS-MOB-149)", async () => {
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();
    fireEvent.press(screen.getByLabelText("Albums"));
    await settle();
    fireEvent.press(screen.getByText("Beach"));
    await settle();
    fireEvent.press(screen.getByLabelText("Album options"));
    fireEvent.press(screen.getByText("Share link…"));
    await settle();
    const release = mockCloud.hold("POST");
    fireEvent.press(screen.getByText("Create link"));
    await settle();
    fireEvent(screen.getByText("Creating…"), "requestClose");
    await settle();
    fireEvent.press(screen.getByLabelText("Album options"));
    fireEvent.press(screen.getByText("Delete album"));
    await settle();
    release();
    await settle();

    expect(mockCloud.requests).toContain("POST");
    expect(mockCloud.linksTo(BEACH)).toEqual([]);
    expect(mockAlbums.has(BEACH)).toBe(false);
  });

  it("says nothing of a link that expired, which opens for nobody, and stops it (PHOTOS-SHARE-080)", async () => {
    mockCloud.addAlbumLink(BEACH, Date.now() - 1_000);
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();

    await deleteBeach();

    expect(said).toEqual(['Delete album: Delete the album "Beach"? The photos stay in your library.']);
    expect(mockCloud.linksTo(BEACH)).toEqual([]);
    expect(mockAlbums.has(BEACH)).toBe(false);
  });

  it("leaves another album open when a slow deletion ends", async () => {
    mockAlbums.set(FOREST, { ...mockAlbums.get(BEACH)!, id: FOREST, title: "Forest" });
    mockCloud.addAlbumLink(BEACH);
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();
    const release = mockCloud.hold("DELETE");
    await deleteBeach();
    fireEvent.press(screen.getByLabelText("Back"));
    await settle();
    fireEvent.press(screen.getByText("Forest"));
    await settle();

    release();
    await settle();
    expect(mockAlbums.has(BEACH)).toBe(false);
    expect(screen.getByLabelText("Album options")).toBeTruthy();
  });
});
