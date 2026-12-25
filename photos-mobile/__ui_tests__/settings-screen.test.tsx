/**
 * What Settings says and offers: signing out during a sync, a "Sync now" with
 * no network, and what the Storage section explains and offers about the
 * sync-down ceilings.
 *
 * The screen runs with the real `useForegroundWork` where a row depends on a
 * sync. Around it sit a fake node whose `syncDrive` the test supplies, the real
 * `readPhoneConditions` over a fake network, disk and battery, and a camera roll
 * that has nothing new.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useState } from "react";
import { AppState } from "react-native";
import {
  ceilingChoices,
  DEFAULT_STAND_IN_STANDARDS,
  DEFAULT_SYNC_DOWN_CEILINGS,
  type StandInCategory,
  type SyncDownCeilings,
} from "@starkeep/protocol-primitives";
import { AppNotAllowedError } from "../src/auth/app-refusal";
import type { MobileNode } from "../src/node";
import { fakeNoticeCloud } from "../__tests__/helpers/fake-notice-cloud";
import { signOutThisPhone } from "../src/platform";
import { SettingsScreen } from "../src/ui/SettingsScreen";
import { useForegroundWork, type ForegroundWork } from "../src/ui/use-foreground-work";
import type { CeilingsView, LibraryState, NodeState, StorageState } from "../src/ui/use-library";

/** The phone's network, as Android reports it. Named `mock…` so the hoisted factories may read it. */
let mockNetwork: { type: "WIFI" | "NONE"; isConnected: boolean };

jest.mock("../src/platform", () => ({
  deviceMedia: {
    getPermissions: async () => ({ granted: true, canAskAgain: true }),
    requestPermissions: async () => ({ granted: true, canAskAgain: true }),
    onChange: () => ({ remove: () => undefined }),
  },
  mediaLocationGranted: () => true,
  onNetworkChange: () => ({ remove: () => undefined }),
  signOutThisPhone: jest.fn(async () => "revoked"),
}));

jest.mock("../src/work/background-task", () => ({
  registerBackgroundWork: async () => undefined,
}));
jest.mock("../src/work/phone-conditions", () => ({
  readRealConditions: () =>
    jest.requireActual("../src/work/device-state").readPhoneConditions({
      network: {
        getNetworkState: async () => ({
          type: mockNetwork.type,
          isConnected: mockNetwork.isConnected,
          isInternetReachable: mockNetwork.isConnected,
        }),
      },
      disk: { readDisk: () => ({ availableBytes: 50_000_000_000, totalBytes: 128_000_000_000 }) },
      power: {
        getPowerState: async () => ({ batteryLevel: 0.8, batteryState: 1, lowPowerMode: false }),
      },
    }),
}));

const MB = 1024 * 1024;

/** A library whose camera roll has nothing new to import. */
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
  importQuietly: async () => ({
    scanned: 0,
    imported: 0,
    skipped: 0,
    failed: 0,
    failures: [],
    records: [],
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

const noUploads = {
  state: "running",
  queued: { fast: { count: 0, bytes: 0 }, full: { count: 0, bytes: 0 } },
  blocked: { count: 0, bytes: 0 },
  backingOff: 0,
  inFlight: { count: 0, bytes: 0 },
  sent: { count: 0, bytes: 0 },
};

/** A phone signed in to the cloud, whose exchanges on Drive's channel do what `syncDrive` does. */
function signedInNode(
  syncDrive: (options: { signal?: AbortSignal }) => Promise<unknown>,
  notices: MobileNode["notices"] = null,
): NodeState {
  const node = {
    engine: {},
    uploads: {
      stats: () => noUploads,
      start: async () => undefined,
      stop: () => undefined,
      onChange: () => () => undefined,
      drain: async () => undefined,
    },
    importGate: () => "open",
    importWithoutPull: () => undefined,
    libraryOwner: () => "user-1",
    syncDrive: jest.fn(syncDrive),
    syncPhotos: async () => null,
    onChannelEnd: () => () => undefined,
    owesChange: () => false,
    notices,
  } as unknown as MobileNode;
  return {
    status: "ready",
    node,
    identity: {} as never,
    clock: {} as never,
    connection: {
      kind: "session",
      baseUrl: "https://d111111abcdef8.cloudfront.net",
      email: "member@example.com",
    },
  };
}

/** The same phone once signed out: the node reopened without a cloud. */
function signedOutNode(): NodeState {
  const node = {
    engine: null,
    uploads: null,
    importGate: () => "open",
    importWithoutPull: () => undefined,
    libraryOwner: () => "user-1",
  } as unknown as MobileNode;
  return { status: "ready", node, identity: {} as never, clock: {} as never, connection: null };
}

const refresh = () => undefined;

/** The Storage section's ceilings, with the library's default sizes on offer. */
function ceilingsView(current: SyncDownCeilings): CeilingsView {
  const categories: StandInCategory[] = ["image", "video"];
  return {
    current,
    defaults: DEFAULT_SYNC_DOWN_CEILINGS.phone,
    choices: Object.fromEntries(
      categories.map((c) => [c, ceilingChoices(DEFAULT_STAND_IN_STANDARDS[c], current[c])]),
    ) as unknown as CeilingsView["choices"],
    canonical: Object.fromEntries(
      categories.map((c) => [c, DEFAULT_STAND_IN_STANDARDS[c].canonicalThreshold]),
    ) as unknown as CeilingsView["canonical"],
  };
}

const quietStorage: StorageState = {
  report: null,
  error: null,
  refresh,
  ceilings: null,
  setCeiling: () => undefined,
};

/** Settings over the real foreground work, as the grid's menu opens it. */
function WorkingSettings({ initial }: { readonly initial: NodeState }) {
  const [node, setNode] = useState(initial);
  const work = useForegroundWork(node, library, quietStorage);
  return (
    <SettingsScreen
      node={node}
      storage={quietStorage}
      work={work}
      sessionEnded={null}
      onSignIn={() => undefined}
      // The app reopens the node, which comes up without its cloud.
      onSignedOut={async () => setNode(signedOutNode())}
      onClose={() => undefined}
    />
  );
}

/** Settings with nothing running, and a Storage section the test drives. */
function StorageSettings({
  initial,
  held,
}: {
  readonly initial: SyncDownCeilings;
  readonly held: number;
}) {
  const [current, setCurrent] = useState(initial);
  const storage: StorageState = {
    report: { heldBytes: held, groups: { "stand-in:image": held } },
    error: null,
    refresh,
    ceilings: ceilingsView(current),
    setCeiling: (category, ceiling) => setCurrent((was) => ({ ...was, [category]: ceiling })),
  };
  const idle: ForegroundWork = {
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
  };
  return (
    <SettingsScreen
      node={signedOutNode()}
      storage={storage}
      work={idle}
      sessionEnded={null}
      onSignIn={() => undefined}
      onSignedOut={async () => undefined}
      onClose={() => undefined}
    />
  );
}

/** A rendered element, as the test renderer holds it. */
type Instance = typeof screen.UNSAFE_root;

/** The words a rendered element shows, nested text included. */
function textOf(instance: Instance): string {
  return instance.children
    .map((child: string | Instance) => (typeof child === "string" ? child : textOf(child)))
    .join("");
}

/** Every line of text on screen. */
function allTexts(): string[] {
  return screen.UNSAFE_root.findAll((n: Instance) => n.type === "Text").map(textOf);
}

/** The words on every control the member can tap. */
function controlLabels(): string[] {
  const labels: string[] = screen.UNSAFE_root.findAll(
    (n: Instance) => typeof n.type !== "string" && typeof n.props.onPress === "function",
  )
    .map(textOf)
    .filter((label: string) => label !== "");
  return [...new Set(labels)];
}

beforeEach(() => {
  // Settings is on screen, so Photos is open, and it syncs only then.
  Object.defineProperty(AppState, "currentState", { get: () => "active", configurable: true });
  mockNetwork = { type: "WIFI", isConnected: true };
  // The sync log lines say nothing a test reads.
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  jest.mocked(signOutThisPhone).mockClear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("a signed-in phone whose sync is running", () => {
  // STA-237: "Sign out" is disabled while a sync runs, so neither tap does
  // anything, and nothing on screen says why.
  it.failing(
    "stops the sync and signs out when the member taps Sign out twice (PHOTOS-MOB-066)",
    async () => {
      let syncStopped = false;
      // A sync that runs until it is told to stop.
      const longSync = (options: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options.signal?.addEventListener("abort", () => {
            syncStopped = true;
            reject(new Error("The sync was stopped"));
          });
        });
      render(<WorkingSettings initial={signedInNode(longSync)} />);
      const syncNow = screen.queryByText("Sync now");
      if (syncNow) fireEvent.press(syncNow);
      expect(screen.getByText("Syncing…")).toBeTruthy();

      fireEvent.press(screen.getByText(/sign out/i));
      fireEvent.press(screen.getByText(/sign out/i));

      await waitFor(() =>
        expect({
          signOuts: jest.mocked(signOutThisPhone).mock.calls.length,
          syncStopped,
          offersSignIn: screen.queryByText("Sign in") !== null,
        }).toEqual({ signOuts: 1, syncStopped: true, offersSignIn: true }),
      );
    },
  );
});

describe("an account that may not use Photos on the cloud", () => {
  it("reads the cloud's sentence alone in the Sync section (PHOTOS-MOB-456)", async () => {
    const sentence = "This account cannot use Photos on this cloud.";
    render(
      <WorkingSettings
        initial={signedInNode(async () => {
          throw new AppNotAllowedError(sentence);
        })}
      />,
    );
    fireEvent.press(await screen.findByText("Sync now"));
    await waitFor(() => expect(screen.getByText(sentence)).toBeTruthy());
  });
});

describe("a member who taps Sign out twice", () => {
  const originalWebSocket = globalThis.WebSocket;
  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    jest.useRealTimers();
  });

  it("is signed out, and the phone listens for no change while the deployment has yet to answer (PHOTOS-MOB-089)", async () => {
    jest.useFakeTimers();
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    const cloud = fakeNoticeCloud();
    globalThis.WebSocket = function () {
      return cloud.createSocket();
    } as unknown as typeof WebSocket;
    let answer!: (outcome: "revoked") => void;
    jest.mocked(signOutThisPhone).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const syncDrive = jest.fn(async () => null);
    render(<WorkingSettings initial={signedInNode(syncDrive, cloud.cloud)} />);
    await act(() => jest.advanceTimersByTimeAsync(15_000));
    expect(cloud.open()).toBe(1);

    fireEvent.press(screen.getByText("Sign out"));
    fireEvent.press(screen.getByText("Tap again to sign out. Syncing stops until you sign in again."));
    expect(cloud.open()).toBe(0);
    syncDrive.mockClear();
    const tickets = cloud.asked.tickets.length;
    await act(() => jest.advanceTimersByTimeAsync(5 * 60_000));
    await act(async () => answer("revoked"));

    expect(
      screen.getByText("Sign in with the Starkeep account your admin created to sync this phone’s photos."),
    ).toBeTruthy();
    expect(screen.getByText("Sign in")).toBeTruthy();
    expect(screen.queryByText("Sync")).toBeNull();
    await act(() => jest.advanceTimersByTimeAsync(20 * 60_000));
    expect(syncDrive).not.toHaveBeenCalled();
    expect(cloud.asked.tickets).toHaveLength(tickets);
  });
});

describe("a signed-in phone with no network connection", () => {
  // STA-232: the Sync section shows the network library's raw error.
  it.failing(
    "says that the phone has no network connection and that syncing resumes once it does (PHOTOS-MOB-076)",
    async () => {
      mockNetwork = { type: "NONE", isConnected: false };
      // What a sync over `expo/fetch` throws with no network: the node passes
      // the fetch's own error on.
      const offline = async () => {
        throw new Error(
          'fetch failed: Unable to resolve host "d111111abcdef8.cloudfront.net": No address associated with hostname',
        );
      };
      render(<WorkingSettings initial={signedInNode(offline)} />);
      await waitFor(() => expect(screen.getByText("Sync now")).toBeTruthy());

      fireEvent.press(screen.getByText("Sync now"));

      await waitFor(() =>
        expect(allTexts()).toContainEqual(
          expect.stringMatching(/^(?=.*\bno network connection\b)(?=.*\bresumes?\b)/i),
        ),
      );
    },
  );
});

describe("the Storage section's ceilings", () => {
  // STA-241: the section shows "Sync-down ceilings" and the choices with no
  // explanation.
  it.failing("explain in one plain sentence what a ceiling decides (PHOTOS-MOB-080)", () => {
    render(<StorageSettings initial={DEFAULT_SYNC_DOWN_CEILINGS.phone} held={0} />);
    expect(screen.getByText("Storage")).toBeTruthy();

    expect(allTexts()).toContainEqual(
      expect.stringMatching(/^(?=.*\boffline\b)(?=.*\blarger\b)(?=.*\bopens?\b)/i),
    );
  });

  // STA-242: Settings offers no way to free space, so the phone keeps every
  // size it ever downloaded.
  it.failing(
    "offer a way to free the space the larger previews take once the member lowers the photo ceiling (PHOTOS-MOB-082)",
    async () => {
      render(<StorageSettings initial={{ image: 2560, video: null }} held={900 * MB} />);
      expect(screen.getByLabelText("Photos ceiling 2560 px")).toBeSelected();

      fireEvent.press(screen.getByLabelText("Photos ceiling 1280 px"));
      await act(async () => undefined);
      expect(screen.getByLabelText("Photos ceiling 1280 px")).toBeSelected();

      expect(controlLabels()).toContainEqual(
        expect.stringMatching(/\b(free|remove|delete|clear)\b/i),
      );
    },
  );
});
