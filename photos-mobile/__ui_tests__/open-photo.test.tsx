/**
 * Opening a photograph from the grid.
 *
 * A tap opens the viewer at once, on the tile's rung. The
 * resolve for the rung the stage wants runs behind it, and its answer mounts as
 * a layer above. See `open` in `useLibraryViewer`.
 */
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { Image, type ImageProps } from "expo-image";
import type { DataRecord, StarkeepId } from "@starkeep/protocol-primitives";
import { LibraryRow, useLibraryViewer, type ViewerHost } from "../src/ui/LibraryGrid";
import type { LibraryItem } from "../src/library";
import { libraryItem, photoRecord } from "./fixtures";

/**
 * The phone's network, as `expo-network` reports it to anything in Photos that
 * asks. Named `mock…` so the hoisted factory may read it.
 */
const mockNetwork = { connected: true };

jest.mock("expo-network/build/ExpoNetwork", () => ({
  __esModule: true,
  default: {
    getNetworkStateAsync: async () =>
      mockNetwork.connected
        ? { type: "WIFI", isConnected: true, isInternetReachable: true }
        : { type: "NONE", isConnected: false, isInternetReachable: false },
    addListener: () => ({ remove: () => undefined }),
    removeAllListeners: () => undefined,
  },
}));

let openItem: (item: LibraryItem) => void = () => undefined;

function Harness({ host, items }: { host: ViewerHost; items: readonly LibraryItem[] }) {
  const viewer = useLibraryViewer(host, items);
  openItem = viewer.open;
  return viewer.element;
}

/** A host whose resolve for each record lands after that record's delay. */
function hostResolvingAfter(delays: ReadonlyMap<string, number>) {
  const host: ViewerHost = {
    onFetch: jest.fn(async () => false),
    onFetchRendition: jest.fn(async () => false),
    onDeriveNow: jest.fn(async () => false),
    onOpenForViewer: jest.fn(
      (item: LibraryItem) =>
        new Promise<LibraryItem>((resolve) =>
          setTimeout(() => resolve(sharp(item)), delays.get(item.record.id) ?? 25),
        ),
    ),
    // Never answers: the Motion Photo probe is not what these tests are about.
    onOpenMotion: jest.fn(() => new Promise<null>(() => undefined)),
    onReadInfo: jest.fn(async () => null),
    onDelete: jest.fn(async () => undefined),
    onLoadMore: jest.fn(),
  };
  return host;
}

/** The rung a resolve finds for the viewer's stage. */
function sharp(item: LibraryItem): LibraryItem {
  return { ...item, uri: `file:///viewer/${item.record.id}.avif` };
}

/** Every `<Image>` URI on screen, in mount order. */
function shownUris(): (string | null)[] {
  return screen
    .UNSAFE_queryAllByType(Image)
    .map((image) => ((image.props as ImageProps).source as { uri: string } | null)?.uri ?? null);
}

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockNetwork.connected = true;
});
afterEach(() => jest.useRealTimers());

describe("opening a photograph", () => {
  it("opens on the tap, on the tile's rung, before any resolve lands", async () => {
    const photo = libraryItem(photoRecord());
    render(
      <Harness host={hostResolvingAfter(new Map([[photo.record.id, 400]]))} items={[photo]} />,
    );

    act(() => openItem(photo));
    expect(shownUris()).toEqual([photo.uri]);
  });

  it("replaces the tile's rung with the resolution when the tile's rung has not drawn yet", async () => {
    // One picture on open, not the tile's rung and then the sharper one a frame
    // or two later.
    const photo = libraryItem(photoRecord());
    render(<Harness host={hostResolvingAfter(new Map([[photo.record.id, 25]]))} items={[photo]} />);

    act(() => openItem(photo));
    await advance(25);
    expect(shownUris()).toEqual([sharp(photo).uri]);
  });

  it("mounts the resolution above the tile's rung once the tile's rung has drawn", async () => {
    const photo = libraryItem(photoRecord());
    render(<Harness host={hostResolvingAfter(new Map([[photo.record.id, 25]]))} items={[photo]} />);

    act(() => openItem(photo));
    const [tile] = screen.UNSAFE_queryAllByType(Image);
    act(() => (tile!.props as ImageProps).onDisplay!());
    await advance(25);
    expect(shownUris()).toEqual([photo.uri, sharp(photo).uri]);
  });

  it("shows the second photograph when it is tapped before the first one's resolve lands", async () => {
    const first = libraryItem(photoRecord());
    const second = libraryItem(photoRecord());
    const host = hostResolvingAfter(
      new Map([
        [first.record.id, 400],
        [second.record.id, 25],
      ]),
    );
    render(<Harness host={host} items={[first, second]} />);

    act(() => openItem(first));
    await advance(10);
    act(() => openItem(second));
    await advance(500);

    // The open record is the one the info button describes.
    fireEvent.press(screen.getByLabelText("Photo info"));
    expect(host.onReadInfo).toHaveBeenLastCalledWith(second.record);
  });
});

/**
 * A host on a phone with no network connection: every download fails. The
 * test also sets `mockNetwork`, so a viewer that asks the phone's network
 * learns the same.
 */
function offlineHost(): ViewerHost {
  return {
    onFetch: jest.fn(async () => false),
    onFetchRendition: jest.fn(async () => false),
    onDeriveNow: jest.fn(async () => false),
    // Nothing new on this phone to resolve to.
    onOpenForViewer: jest.fn(async (item: LibraryItem) => item),
    onOpenMotion: jest.fn(async () => null),
    onReadInfo: jest.fn(async () => null),
    onDelete: jest.fn(async () => undefined),
    onLoadMore: jest.fn(),
  };
}

/** A photo from the member's computer, with nothing of it on this phone. */
function notOnThePhone(record: DataRecord = photoRecord()): LibraryItem {
  return libraryItem(record, {
    uri: null,
    bytesHere: false,
    missingRendition: `${record.id.slice(0, -1)}R` as StarkeepId,
  });
}

/** A text node's words, joined. */
function wordsOf(children: unknown): string {
  if (typeof children === "string" || typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(wordsOf).join("");
  return "";
}

/** A rendered element, as the test renderer has it. */
interface Host {
  readonly type: unknown;
  readonly props: Record<string, unknown>;
}

/** What the screen says: every text, and every label and hint a screen reader reads. */
function said(): string[] {
  const texts = screen.UNSAFE_queryAllByType(Text).map((node) => wordsOf(node.props.children));
  const hosts: Host[] = screen.UNSAFE_root.findAll((node: Host) => typeof node.type === "string");
  const spoken = hosts
    .flatMap((node) => [
      node.props["accessibilityLabel"],
      node.props["accessibilityHint"],
      node.props["aria-label"],
    ])
    .filter((value): value is string => typeof value === "string");
  return [...texts, ...spoken].filter((text) => text.trim() !== "");
}

/**
 * Let time pass, a quarter second at a time, until the screen says something
 * `wanted` matches or `limitMs` runs out, so a fix that takes another route to
 * the message still reaches it.
 */
async function untilSaid(wanted: (text: string) => boolean, limitMs = 30_000) {
  for (let waited = 0; waited < limitMs && !said().some(wanted); waited += 250) {
    await advance(250);
  }
}

describe("a photo from the member's computer with nothing on the phone", () => {
  it.failing(
    "carries a cloud mark on its tile that says it opens with a network connection (PHOTOS-MOB-018)",
    () => {
      // Fails as expected, STA-226: the tile carries a bare mark with no explanation.
      const photo = notOnThePhone();
      render(<LibraryRow row={{ items: [photo], tileSize: 180 }} onOpen={jest.fn()} />);
      expect(said()).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/\bcloud\b/i),
          expect.stringMatching(/\b(network|connection|online)\b/i),
        ]),
      );
    },
  );

  it.failing(
    "says the photo is not on the phone and to connect to a network, when the phone has no network connection (PHOTOS-MOB-030)",
    async () => {
      // Fails as expected, STA-227: the viewer names neither the photo nor the remedy.
      const sentence = "This photo is not on this phone. Connect to a network to view it.";
      mockNetwork.connected = false;
      const photo = notOnThePhone();
      render(<Harness host={offlineHost()} items={[photo]} />);

      act(() => openItem(photo));
      await untilSaid((text) => text === sentence);
      expect(said()).toContain(sentence);
    },
  );
});

describe("a video from the member's computer whose copies are not on the phone", () => {
  it.failing(
    "says the video needs a network connection to play, when the phone has no network connection (PHOTOS-MOB-034)",
    async () => {
      // Fails as expected, STA-228: the play button shows "Loading…" and then the play button again.
      const record = { ...photoRecord(), type: "video/mp4", mimeType: "video/mp4" } as DataRecord;
      // The poster is on the phone; the copies that play are not.
      const video = { ...notOnThePhone(record), uri: `file:///poster/${record.id}.avif` };
      mockNetwork.connected = false;
      render(<Harness host={offlineHost()} items={[video]} />);

      act(() => openItem(video));
      const [poster] = screen.UNSAFE_queryAllByType(Image);
      act(() => (poster!.props as ImageProps).onDisplay!());
      await advance(100);
      fireEvent.press(screen.getByLabelText("Play"));
      const aboutTheNetwork = /\b(network|connection|online|offline|internet)\b/i;
      await untilSaid((text) => aboutTheNetwork.test(text));
      expect(said()).toContainEqual(expect.stringMatching(aboutTheNetwork));
    },
  );
});
