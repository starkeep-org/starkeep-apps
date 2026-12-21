/**
 * The grid while photos wait for their files (PHOTOS-MOBSYNC-070 and
 * PHOTOS-MOBSYNC-071): the real `useLibrary` over a database in memory.
 */
import { act, renderHook } from "@testing-library/react-native";
import { createDataRecord, createHLCClock, type DataRecord } from "@starkeep/protocol-primitives";
import { MockDatabaseAdapter } from "@starkeep/storage-adapter";
import { libraryPageSize, MAX_RELOADED_PAGES, useLibrary, type NodeState } from "../src/ui/use-library";

// Making a preview is native work. Here it never finishes, so no tile changes by itself.
const mockDerive = jest.fn(() => new Promise(() => undefined));
const mockRemoveUpgradeCopies = jest.fn();
jest.mock("../src/platform", () => ({
  deriveRecordFor: () => mockDerive(),
  removeUpgradeCopies: () => mockRemoveUpgradeCopies(),
}));
jest.mock("../src/work/node-handle", () => ({}));

const PAGE = libraryPageSize();
const clock = createHLCClock({ nodeId: "phone" });

let database: MockDatabaseAdapter;
/** Keys whose file is on this phone. Every other photo waits. */
let files: Set<string>;
let node: NodeState;
let seq = 0;
/** The previews whose file the cloud holds, by record id. */
let inCloud: Set<string>;
/** Each fetch of a preview that the grid asked for. */
let fetched: string[];

/** Photos taken one after another, the last one newest, with or without a file here. */
async function add(count: number, options: { readonly files: boolean }): Promise<DataRecord[]> {
  const added: DataRecord[] = [];
  for (let i = 0; i < count; i += 1) {
    seq += 1;
    const record = createDataRecord(
      {
        type: "image/jpeg",
        originAppId: "photos",
        contentHash: String(seq).padStart(64, "0"),
        objectStorageKey: `common-data/image/${seq}`,
        sizeBytes: 1024,
        originalFilename: `file-${seq}`,
      },
      clock,
    );
    await database.put(record);
    if (options.files) files.add(record.objectStorageKey!);
    added.push(record);
  }
  return added;
}

beforeEach(async () => {
  seq = 0;
  database = new MockDatabaseAdapter();
  await database.init();
  files = new Set();
  inCloud = new Set();
  fetched = [];
  mockDerive.mockReset().mockReturnValue(new Promise(() => undefined));
  node = {
    status: "ready",
    node: {
      databaseAdapter: database,
      objectStorage: { localFileUriFor: (key: string) => (files.has(key) ? `file:///${key}` : null) },
      mediaAliases: null,
      motionIndex: null,
      librarySettings: { standards: () => undefined },
      engine: {},
      fetchBlob: async (record: DataRecord) => {
        fetched.push(record.id);
        if (!inCloud.has(record.id)) return false;
        files.add(record.objectStorageKey!);
        return true;
      },
    },
  } as unknown as NodeState;
});

async function openLibrary() {
  const { result } = renderHook(() => useLibrary(node));
  // The first read starts by itself.
  for (let i = 0; i < 100 && !result.current.loaded; i += 1) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  }
  expect(result.current.error).toBeNull();
  return {
    state: () => result.current,
    ids: () => result.current.items.map((item) => item.record.id),
    loadMore: () => act(async () => result.current.loadMore()),
    reload: () => act(async () => result.current.reload()),
    /** Let the grid's own fetches and encodes end. */
    settle: () => act(async () => new Promise((resolve) => setTimeout(resolve, 20))),
  };
}

const newestFirst = (records: readonly DataRecord[]) => [...records].reverse().map((r) => r.id);

describe("the copy that an upgrade made", () => {
  beforeEach(() => mockRemoveUpgradeCopies.mockClear());

  it("goes once the library shows, and not before", async () => {
    await add(3, { files: true });
    const query = jest.spyOn(database, "query").mockRejectedValueOnce(new Error("database disk image is malformed"));
    const { result } = renderHook(() => useLibrary(node));
    for (let i = 0; i < 100 && !result.current.error; i += 1) {
      await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    }
    expect(mockRemoveUpgradeCopies).not.toHaveBeenCalled();

    query.mockRestore();
    await act(async () => result.current.reload());
    expect(result.current.items).toHaveLength(3);
    await act(async () => result.current.reload());
    expect(mockRemoveUpgradeCopies).toHaveBeenCalledTimes(1);
  });
});

describe("the grid while newer photos wait for their files", () => {
  it("keeps every photo it showed, through many syncs (PHOTOS-MOBSYNC-070)", async () => {
    const shown = await add(3 * PAGE, { files: true });
    const library = await openLibrary();
    while (library.state().hasMore) await library.loadMore();
    expect(library.ids()).toEqual(newestFirst(shown));

    // More than a reload reads through: the phone knows them, and no file has arrived.
    const waiting = await add((MAX_RELOADED_PAGES + 2) * PAGE, { files: false });
    for (let sync = 0; sync < 3; sync += 1) {
      await library.reload();
      expect(library.ids()).toEqual(newestFirst(shown));
    }

    // The files arrive, newest first, and the photos appear above.
    for (const record of waiting) files.add(record.objectStorageKey!);
    await library.reload();
    expect(library.ids().slice(0, PAGE)).toEqual(newestFirst(waiting).slice(0, PAGE));
  });

  it("reaches every older photo by scrolling after such a sync", async () => {
    const older = await add(3 * PAGE, { files: true });
    const library = await openLibrary();
    expect(library.ids()).toHaveLength(PAGE);
    await add((MAX_RELOADED_PAGES + 2) * PAGE, { files: false });
    await library.reload();
    expect(library.ids()).toEqual(newestFirst(older).slice(0, PAGE));
    while (library.state().hasMore) await library.loadMore();
    expect(library.ids()).toEqual(newestFirst(older));
  });

  it("scrolls on to the next photo past a page that all waits", async () => {
    const older = await add(5, { files: true });
    await add(2 * PAGE, { files: false });
    const newest = await add(PAGE, { files: true });
    const library = await openLibrary();
    expect(library.ids()).toEqual(newestFirst(newest));
    // The list asks once, and again only after its length changed.
    await library.loadMore();
    expect(library.ids()).toEqual([...newestFirst(newest), ...newestFirst(older)]);
  });

  it("shows older photos when Photos opens while the newest ones wait", async () => {
    const older = await add(2 * PAGE, { files: true });
    await add((MAX_RELOADED_PAGES + 2) * PAGE, { files: false });
    const library = await openLibrary();
    expect(library.ids().slice(0, PAGE)).toEqual(newestFirst(older).slice(0, PAGE));
  });

  it("keeps the grid's length when a few of the newest photos wait", async () => {
    await add(5 * PAGE, { files: true });
    await add(5, { files: false });
    const library = await openLibrary();
    await library.loadMore();
    const before = library.ids();
    for (let sync = 0; sync < 5; sync += 1) await library.reload();
    expect(library.ids()).toEqual(before);
  });

  it("keeps every photo it showed when the files of the newest ones arrive (PHOTOS-MOBSYNC-070)", async () => {
    await add(3 * PAGE, { files: true });
    const waiting = await add(5, { files: false });
    const library = await openLibrary();
    const before = library.ids();
    expect(before.length).toBeGreaterThan(PAGE);

    for (const record of waiting) files.add(record.objectStorageKey!);
    await library.reload();
    expect(library.ids().slice(0, 5)).toEqual(newestFirst(waiting));
    expect(library.ids()).toEqual(expect.arrayContaining(before));
  });

  it("drops a photo that was deleted", async () => {
    const shown = await add(3, { files: true });
    const library = await openLibrary();
    await add((MAX_RELOADED_PAGES + 2) * PAGE, { files: false });
    await database.delete(shown[0]!.id, clock.now());
    await library.reload();
    expect(library.ids()).toEqual(newestFirst(shown.slice(1)));
  });

  it("reads a bounded number of photos on each sync, however many wait", async () => {
    await add(2 * PAGE, { files: true });
    const library = await openLibrary();
    await add((MAX_RELOADED_PAGES + 20) * PAGE, { files: false });
    const query = jest.spyOn(database, "query");
    await library.reload();
    const read = (await Promise.all(query.mock.results.map((r) => r.value as ReturnType<typeof database.query>)))
      .reduce((sum, page) => sum + page.records.length, 0);
    expect(read).toBeLessThanOrEqual((MAX_RELOADED_PAGES + 1) * PAGE);
  });
});

describe("a photo whose preview's record reached the phone before the preview's file reached the cloud", () => {
  /** Give a photo a preview, as the device that made it does. */
  async function addPreview(photo: DataRecord): Promise<DataRecord> {
    const preview = createDataRecord(
      {
        type: "image/webp",
        originAppId: "photos",
        contentHash: photo.contentHash!.replace(/^0/, "f"),
        objectStorageKey: `${photo.objectStorageKey}-640`,
        sizeBytes: 512,
        originalFilename: photo.originalFilename!,
        parentId: photo.id,
        standInRole: "smaller",
        fidelity: 640,
      },
      clock,
    );
    await database.put(preview);
    return preview;
  }

  it("stays blurred through later syncs, and shows after the member returns to Photos", async () => {
    const [photo] = await add(1, { files: false });
    const preview = await addPreview(photo!);
    const library = await openLibrary();
    const picture = () => library.state().items[0]!.paintedRendition;
    expect(library.ids()).toEqual([photo!.id]);
    await library.settle();
    expect(fetched).toEqual([preview.id]);

    // The file reaches the cloud. A sync alone sends no request for it.
    inCloud.add(preview.id);
    for (let sync = 0; sync < 3; sync += 1) await library.reload();
    await library.settle();
    expect(fetched).toEqual([preview.id]);
    expect(picture()).toBeNull();

    // A return lets the grid try again, once its sync ends.
    act(() => library.state().retryMissingFiles());
    await library.reload();
    await library.settle();
    expect(fetched).toEqual([preview.id, preview.id]);
    expect(picture()).toBe(preview.id);
  });

  it("does not make the phone try again to read a photo it could not read", async () => {
    await add(1, { files: true });
    mockDerive.mockResolvedValue(null);
    const library = await openLibrary();
    await library.settle();
    expect(mockDerive).toHaveBeenCalledTimes(1);
    act(() => library.state().retryMissingFiles());
    await library.reload();
    await library.settle();
    expect(mockDerive).toHaveBeenCalledTimes(1);
  });
});
