/**
 * A library and an album whose photos all wait for their files: the phone
 * knows the photos, and no file of any has arrived (PHOTOS-MOB-147 and
 * PHOTOS-MOBSYNC-071).
 *
 * The screen runs over the real `useLibrary` and `useAlbums`, with a database
 * in memory.
 */
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { createDataRecord, createHLCClock, type DataRecord } from "@starkeep/protocol-primitives";
import { MockDatabaseAdapter } from "@starkeep/storage-adapter";
import { HomeScreen } from "../src/ui/HomeScreen";
import type { NodeState } from "../src/ui/use-library";

const BEACH = "4de58a3c4d2a33014de58a3c4d2a3301";

jest.mock("../src/platform", () => ({ removeUpgradeCopies: () => undefined, currentLinkChannel: () => null }));
jest.mock("../src/work/node-handle", () => ({}));
jest.mock("../src/auth/session", () => ({ onSessionRejected: () => () => undefined }));
// Named `mock…` so the hoisted factory below may read it.
let mockNode: NodeState;
jest.mock("../src/ui/use-library", () => ({
  ...jest.requireActual("../src/ui/use-library"),
  useNode: () => ({ state: mockNode, reopen: async () => undefined }),
  useStorage: () => ({ report: null, error: null, refresh: () => undefined, ceilings: null }),
}));
jest.mock("../src/ui/use-foreground-work", () => ({
  useForegroundWork: () => ({
    syncing: false,
    syncError: null,
    updateNeeded: null,
    uploads: null,
    syncNow: () => undefined,
    signOut: async () => undefined,
    catchUpNow: async () => undefined,
    mediaAccess: "granted",
    requestMediaAccess: async () => undefined,
    importGate: "open",
    importWithoutPull: () => undefined,
  }),
}));
jest.mock("../src/ui/use-share", () => ({
  useShare: () => ({ available: false, share: () => undefined }),
}));

const clock = createHLCClock({ nodeId: "desktop" });
let records: DataRecord[];

async function phoneKnows(count: number) {
  const database = new MockDatabaseAdapter();
  await database.init();
  records = [];
  for (let i = 1; i <= count; i += 1) {
    const record = createDataRecord(
      {
        type: "image/jpeg",
        originAppId: "photos",
        contentHash: String(i).padStart(64, "0"),
        objectStorageKey: `common-data/image/${i}`,
        sizeBytes: 1024,
        originalFilename: `file-${i}`,
      },
      clock,
    );
    await database.put(record);
    records.push(record);
  }
  mockNode = {
    status: "ready",
    node: {
      databaseAdapter: database,
      objectStorage: { localFileUriFor: () => null },
      mediaAliases: null,
      motionIndex: null,
      librarySettings: { standards: () => undefined },
      captions: {},
      albums: {
        list: async () => [
          {
            id: BEACH,
            title: "Beach",
            coverRecordId: null,
            createdAtMs: 1,
            memberCount: records.length,
            cover: records.at(-1) ?? null,
            lastModifiedMs: 1,
          },
        ],
        members: async () => records,
      },
    },
  } as unknown as NodeState;
}

async function settle() {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  }
}

async function openBeach() {
  fireEvent.press(screen.getByLabelText("Albums"));
  await settle();
  fireEvent.press(screen.getByText("Beach"));
  await settle();
}

describe("photos that all wait for their files", () => {
  it("leave the grid without a message that the library is empty (PHOTOS-MOBSYNC-071)", async () => {
    await phoneKnows(2);
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();
    expect(screen.queryByText("No photos yet.")).toBeNull();
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it("count in their album, which shows no message that it is empty (PHOTOS-MOB-147)", async () => {
    await phoneKnows(2);
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();
    await openBeach();
    expect(screen.queryByText("0 items")).toBeNull();
    expect(screen.getAllByText("2 items").length).toBeGreaterThan(0);
    expect(screen.queryByText(/^No photos yet/)).toBeNull();
  });
});

describe("a library and an album with no photo at all", () => {
  it("say so", async () => {
    await phoneKnows(0);
    render(<HomeScreen onConnect={jest.fn()} />);
    await settle();
    expect(screen.getByText("No photos yet.")).toBeTruthy();
    await openBeach();
    expect(screen.getByText(/^No photos yet\. To add photos/)).toBeTruthy();
  });
});
