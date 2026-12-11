/**
 * Deleting a shared album on a phone with no network connection.
 *
 * The screen runs with the library, the foreground work and sharing mocked, as
 * in `photos-notices.test.tsx`. The albums and the links run through the real
 * `useAlbums` and `useLinks`, over an album store in memory and a fake cloud
 * that answers the link calls `photos/public-links.ts` makes.
 */
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";
import { ALBUM_LABEL_KEY } from "@starkeep/photos-albums";
import { HomeScreen } from "../src/ui/HomeScreen";
import type { AlbumStore, AlbumSummary } from "../src/photos/albums";
import type { ForegroundWork } from "../src/ui/use-foreground-work";

const BEACH = "4de58a3c4d2a33014de58a3c4d2a3301";

interface Share {
  readonly id: string;
  readonly linkToken: string;
  readonly source: { readonly kind: "label"; readonly key: string; readonly value: string };
  readonly title: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number | null;
}

/** The cloud's public links, and whether the phone can reach it. Named `mock…` for the hoisted factories. */
const mockCloud = { reachable: true, shares: [] as Share[] };

/** A minimal answer, as `fetch` would give it. */
function answer(status: number, body: unknown): Response {
  return { ok: status < 400, status, json: async () => body } as unknown as Response;
}

async function mockCloudFetch(url: string, init?: { method?: string }): Promise<Response> {
  if (!mockCloud.reachable) throw new TypeError("Network request failed");
  const path = new URL(url).pathname;
  const method = init?.method ?? "GET";
  if (method === "GET" && path === "/apps/photos/data/public-shares") {
    return answer(200, { publicShares: mockCloud.shares, mayPublish: true });
  }
  const stop = /^\/apps\/photos\/data\/public-shares\/([^/]+)$/.exec(path);
  if (method === "DELETE" && stop) {
    mockCloud.shares = mockCloud.shares.filter((share) => share.id !== stop[1]);
    return answer(200, {});
  }
  return answer(404, { error: "Not found" });
}

jest.mock("../src/platform", () => ({
  currentLinkChannel: () => ({
    baseUrl: "https://cloud.example",
    fetch: (url: string, init?: { method?: string }) => mockCloudFetch(url, init),
  }),
}));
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
  mockCloud.reachable = true;
  mockCloud.shares = [
    {
      id: "0b6f2a4e-1c3d-4e5f-8a9b-0c1d2e3f4a5b",
      linkToken: "tok",
      source: { kind: "label", key: ALBUM_LABEL_KEY, value: BEACH },
      title: "Beach",
      createdAtMs: 0,
      expiresAtMs: null,
    },
  ];
  // The member confirms "Delete album".
  jest.spyOn(Alert, "alert").mockImplementation((title, _message, buttons?: AlertButton[]) => {
    if (title === "Delete album") buttons?.find((button) => button.text === "Delete")?.onPress?.();
  });
});
afterEach(() => jest.restoreAllMocks());

describe("a shared album deleted on a phone with no network connection", () => {
  it.failing(
    "stops the album's link once the phone reaches the cloud again (PHOTOS-MOB-112)",
    async () => {
      // Fails as expected, STA-266: Photos deletes the album and never stops its link.
      mockCloud.reachable = false;
      const first = render(<HomeScreen onConnect={jest.fn()} />);
      await settle();

      fireEvent.press(screen.getByLabelText("Albums"));
      await settle();
      fireEvent.press(screen.getByText("Beach"));
      await settle();
      fireEvent.press(screen.getByLabelText("Album options"));
      fireEvent.press(screen.getByText("Delete album"));
      await settle();

      // The Albums tab no longer lists "Beach".
      expect(screen.getByLabelText("Albums")).toBeTruthy();
      expect(screen.queryByText("Beach")).toBeNull();

      // The phone reaches the cloud again, and the member opens Photos.
      mockCloud.reachable = true;
      first.unmount();
      render(<HomeScreen onConnect={jest.fn()} />);
      await settle();

      expect(mockCloud.shares.map((share) => share.source.value)).toEqual([]);
    },
  );
});
