/**
 * A library that does not open: what Photos shows in place of the grid, and
 * what "Try again" and "Continue without a copy" do (PHOTOS-MOBSYNC-057, 065).
 *
 * The screen runs over the real `useNode` and `useLibrary`. Opening the node is
 * the edge, because it reaches SQLite; `__tests__/library-upgrade.test.ts`
 * covers what a full phone's upgrade does to the database.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { Image } from "expo-image";
import { createDataRecord, createHLCClock, DEFAULT_STAND_IN_STANDARDS } from "@starkeep/protocol-primitives";
import { MigrationError, MockDatabaseAdapter } from "@starkeep/storage-adapter";
import { PhoneFullError } from "../src/db/upgrade-copy";
import { HomeScreen } from "../src/ui/HomeScreen";

/** What opening the node does next: an error to throw, or null to open it. */
let mockRefusal: Error | null;
let mockNode: unknown;
/** The phone's free space. */
let mockFreeBytes: number;
const mockClose = jest.fn(async () => undefined);
/** What each try to open the library asked of the upgrade. */
let mockTries: string[];

jest.mock("../src/platform", () => ({
  currentLinkChannel: () => null,
  removeUpgradeCopies: () => undefined,
  usableDiskBytes: async () => mockFreeBytes,
  bringUpNode: async (options?: { withoutCopy?: boolean }) => {
    mockTries.push(options?.withoutCopy ? "without a copy" : "with a copy");
    if (mockRefusal) throw mockRefusal;
    return { node: mockNode, identity: { nodeId: "phone" }, connection: null };
  },
  deriveRecordFor: () => new Promise(() => undefined),
}));
jest.mock("../src/work/node-handle", () => ({
  acquireNode: async (opener = jest.requireMock("../src/platform").bringUpNode) => ({
    ...(await opener()),
    release: async () => undefined,
  }),
  closeNodeForReset: () => mockClose(),
}));
jest.mock("../src/auth/session", () => ({ onSessionRejected: () => () => undefined }));
jest.mock("../src/ui/use-foreground-work", () => ({
  useForegroundWork: (node: { status: string }) => ({
    syncing: false,
    syncError: null,
    updateNeeded: null,
    uploads: null,
    syncNow: () => undefined,
    catchUpNow: async () => undefined,
    mediaAccess: "granted",
    requestMediaAccess: async () => undefined,
    importGate: node.status === "ready" ? "open" : null,
    importWithoutPull: () => undefined,
  }),
}));
jest.mock("../src/ui/use-share", () => ({
  useShare: () => ({ available: false, share: () => undefined }),
}));

const KEYS = ["common-data/image/1", "common-data/image/2", "common-data/image/3"];

beforeEach(async () => {
  mockFreeBytes = 50_000_000_000;
  mockTries = [];
  mockClose.mockClear();
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  const clock = createHLCClock({ nodeId: "phone" });
  const database = new MockDatabaseAdapter();
  await database.init();
  for (const [i, key] of KEYS.entries()) {
    await database.put(
      createDataRecord(
        {
          type: "image/jpeg",
          originAppId: "photos",
          contentHash: String(i).padStart(64, "0"),
          objectStorageKey: key,
          sizeBytes: 1024,
          originalFilename: `file-${i}`,
        },
        clock,
      ),
    );
  }
  mockNode = {
    databaseAdapter: database,
    objectStorage: { localFileUriFor: (key: string) => `file:///${key}` },
    mediaAliases: null,
    motionIndex: null,
    librarySettings: { standards: () => DEFAULT_STAND_IN_STANDARDS },
    captions: {},
    albums: { list: async () => [], members: async () => [] },
    deviceSettings: () => ({ standInCeilings: {} }),
    storageReport: () => ({ groups: {}, heldBytes: 0 }),
  };
});
afterEach(() => jest.restoreAllMocks());

async function settle() {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  }
}
async function openPhotos() {
  render(<HomeScreen onConnect={jest.fn()} />);
  await settle();
}
/** The grid's tiles, one per photo. */
const tiles = () => screen.UNSAFE_queryAllByType(Image).length;

it("asks for space, and shows every photo after the member frees it and tries again (PHOTOS-MOBSYNC-057)", async () => {
  mockRefusal = new PhoneFullError(200, 100);
  await openPhotos();
  expect(screen.getByText("Free up space on this phone.")).toBeTruthy();
  expect(screen.queryByText("Loading…")).toBeNull();
  expect(screen.queryByText("No photos yet.")).toBeNull();
  expect(tiles()).toBe(0);

  // Still too full: the message stays.
  fireEvent.press(screen.getByText("Try again"));
  await settle();
  expect(screen.getByText("Free up space on this phone.")).toBeTruthy();

  mockRefusal = null;
  fireEvent.press(screen.getByText("Try again"));
  await settle();
  expect(screen.queryByText("Free up space on this phone.")).toBeNull();
  expect(screen.queryByText("Try again")).toBeNull();
  expect(tiles()).toBe(KEYS.length);
});

it("goes on without a copy once the member says so, and for that try alone (PHOTOS-MOBSYNC-065, PHOTOS-MOBSYNC-066)", async () => {
  mockRefusal = new PhoneFullError(200, 100);
  await openPhotos();
  // As a screen reader names them, the safe way first.
  const words = screen.getAllByRole("button").flatMap((button) => within(button).queryAllByText(/./));
  expect(words.map((word) => word.props.children)).toEqual(["Try again", "Continue without a copy"]);

  // No room for the upgrade itself: the same screen.
  mockRefusal = new MigrationError("FAILED", "Upgrade 0002_common_data failed: database or disk is full.", "0002_common_data");
  fireEvent.press(screen.getByRole("button", { name: "Continue without a copy" }));
  await settle();
  expect(screen.getByText("Free up space on this phone.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  await settle();
  expect(mockTries).toEqual(["with a copy", "without a copy", "with a copy"]);

  mockRefusal = null;
  fireEvent.press(screen.getByRole("button", { name: "Continue without a copy" }));
  await settle();
  expect(tiles()).toBe(KEYS.length);
  expect(screen.queryByText("Continue without a copy")).toBeNull();
});

it.each([
  ["a phone too full to open the library", new Error("database or disk is full")],
  ["a full phone before any copy", new MigrationError("FAILED", "Upgrade 0001_baseline failed: database or disk is full.", "0001_baseline")],
  ["a newer library", new MigrationError("AHEAD_BREAKING", "The phone's library holds upgrade 0009_later.")],
  ["an upgrade that failed", new MigrationError("FAILED", "Upgrade 0002_common_data failed: no such column.", "0002_common_data")],
  ["a damaged library", new Error("database disk image is malformed")],
])("offers no way past %s", async (_, refusal) => {
  mockRefusal = refusal;
  await openPhotos();
  expect(screen.queryByText("Continue without a copy")).toBeNull();
});

it("asks for space when the phone is too full to open the library, and opens it once there is room (PHOTOS-MOBSYNC-059)", async () => {
  // SQLite's words on a disk with no free byte, which name no lack of space.
  mockRefusal = new Error("[op-sqlite] unable to open database file");
  mockFreeBytes = 0;
  await openPhotos();
  expect(screen.getByText("Free up space on this phone.")).toBeTruthy();
  expect(screen.queryByText("Loading…")).toBeNull();

  mockFreeBytes = 50_000_000_000;
  mockRefusal = null;
  fireEvent.press(screen.getByText("Try again"));
  await settle();
  expect(screen.queryByText("Free up space on this phone.")).toBeNull();
  expect(tiles()).toBe(KEYS.length);
});

it("stops asking for space when there is room and the library still does not open", async () => {
  mockRefusal = new Error("database disk image is malformed");
  mockFreeBytes = 0;
  await openPhotos();
  expect(screen.getByText("Free up space on this phone.")).toBeTruthy();

  mockFreeBytes = 50_000_000_000;
  fireEvent.press(screen.getByText("Try again"));
  await settle();
  expect(screen.queryByText("Free up space on this phone.")).toBeNull();
  expect(screen.getByText("Photos cannot open your library.")).toBeTruthy();
});

it("asks for an update when a newer Photos upgraded the library, with no button that cannot help", async () => {
  mockRefusal = new MigrationError("AHEAD_BREAKING", "The phone's library holds upgrade 0009_later.");
  await openPhotos();
  expect(screen.getByText("Update Photos.")).toBeTruthy();
  expect(screen.queryByText("Try again")).toBeNull();
  expect(screen.queryByText("Loading…")).toBeNull();
});

it("says so when the library cannot open, and writes the cause to the device log", async () => {
  mockRefusal = new Error("database disk image is malformed");
  await openPhotos();
  expect(screen.getByText("Photos cannot open your library.")).toBeTruthy();
  expect(screen.getByText("Try again")).toBeTruthy();
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("database disk image is malformed"));
});
