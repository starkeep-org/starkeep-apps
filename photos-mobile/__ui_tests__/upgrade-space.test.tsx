/**
 * What `platform.ts` tells an upgrade about the phone's free space (STA-295).
 *
 * Android keeps blocks that no app may write. One source of the free space
 * counts them and the other does not. `__tests__/upgrade-copy.test.ts` covers
 * what the answer does to the copy.
 */
import { PhoneFullError, UPGRADE_HEADROOM_BYTES } from "../src/db/upgrade-copy";
import { bringUpNode } from "../src/platform";

/** The free space with the blocks that Android keeps, or null when nobody can say. */
let mockFree: number | null;
/** The bytes an app may still write, or null when the phone cannot say. */
let mockUsable: number | null;
/** Where the open library's upgrades ask for a copy's path. */
let mockCopyFor: (id: string) => string | null;

jest.mock("@op-engineering/op-sqlite", () => ({ open: jest.fn() }));
jest.mock("expo-file-system", () => ({
  // Every file is missing, so an upgrade needs its headroom alone.
  File: class {
    exists = false;
    size = null;
  },
  Directory: class {
    list = () => [];
  },
  Paths: {
    document: { uri: "file:///docs/" },
    cache: { uri: "file:///cache/" },
    get availableDiskSpace() {
      return mockFree;
    },
  },
  UploadType: {},
}));
jest.mock("expo-file-system/legacy", () => ({
  getFreeDiskStorageAsync: async () => {
    if (mockUsable === null) throw new Error("no answer");
    return mockUsable;
  },
}));
jest.mock("expo-media-library", () => ({}));
jest.mock("../src/node-identity", () => ({ loadNodeIdentity: async () => ({ nodeId: "phone", created: false }) }));
jest.mock("../src/media/motion-photo-playback", () => ({ sweepMotionScratch: () => undefined }));
jest.mock("../src/auth/session", () => ({
  finishPendingSignOut: async () => undefined,
  loadSignedIn: async () => null,
}));
jest.mock("../src/node", () => ({
  createMobileNode: async (options: { migrate: { copies: { path(id: string): string | null } } }) => {
    mockCopyFor = (id) => options.migrate.copies.path(id);
    return {};
  },
}));

/** What Android keeps for itself. */
const KEPT = 128 * 1024 * 1024;

async function open(free: number | null, usable: number | null): Promise<void> {
  mockFree = free;
  mockUsable = usable;
  await bringUpNode();
}

it("leaves out what Android keeps for itself, and is asked again at each try", async () => {
  await open(UPGRADE_HEADROOM_BYTES - 1 + KEPT, UPGRADE_HEADROOM_BYTES - 1);
  expect(() => mockCopyFor("0002_names")).toThrow(PhoneFullError);

  await open(UPGRADE_HEADROOM_BYTES + KEPT, UPGRADE_HEADROOM_BYTES);
  expect(mockCopyFor("0002_names")).toContain("local.sqlite.before-0002_names");
});

it("follows what an earlier upgrade of the same launch wrote", async () => {
  await open(UPGRADE_HEADROOM_BYTES + KEPT, UPGRADE_HEADROOM_BYTES);
  mockCopyFor("0002_names");
  mockFree = UPGRADE_HEADROOM_BYTES + KEPT - 1;
  expect(() => mockCopyFor("0003_more")).toThrow(PhoneFullError);
});

it("holds no upgrade back for an answer that the phone cannot give", async () => {
  await open(UPGRADE_HEADROOM_BYTES, null);
  expect(mockCopyFor("0002_names")).toContain("before-");
  await open(null, UPGRADE_HEADROOM_BYTES);
  expect(mockCopyFor("0002_names")).toContain("before-");
  await open(null, null);
  expect(mockCopyFor("0002_names")).toContain("before-");
});

it("asks for no copy in the one try that goes on without it", async () => {
  await open(UPGRADE_HEADROOM_BYTES - 1, UPGRADE_HEADROOM_BYTES - 1);
  expect(() => mockCopyFor("0002_names")).toThrow(PhoneFullError);
  await bringUpNode({ withoutCopy: true });
  expect(mockCopyFor("0002_names")).toBeNull();
  expect(mockCopyFor("photos-mobile/0001")).toBeNull();
  await bringUpNode();
  expect(() => mockCopyFor("0002_names")).toThrow(PhoneFullError);
});
