/**
 * An open Photos whose requests get no answer, such as after a router restart.
 * The real owner of the open app's schedule runs over the real node, and the
 * cloud in the same process loses the answers that a test names. A lost answer
 * ends as the phone's network client ends it, after a minute without a byte.
 * `NetworkLimitsTest.kt` shows that the client does so.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDataRecord, createHLCClock, type DataRecord } from "@starkeep/protocol-primitives";
import type { MobileNode } from "../src/node";
import { describeUploads } from "../src/ui/upload-text";
import type { NetworkSnapshot } from "../src/work/device-state";
import type { OpenAppSync } from "../src/work/open-app-sync";
import { MOBILE_DATA, openPhotos, pass, photosInGrid, WIFI } from "./helpers/open-photos";
import {
  cameraRoll,
  fakeCloud,
  importRoll,
  openPhone,
  phoneFolder,
  photoBytes,
  photoHash,
  photosOnComputer,
  type CameraRoll,
  type FakeCloud,
} from "./helpers/phone";

// A test that times out goes on, and its loop then moves the clock of the tests
// after it. Half an hour a second at a time takes long on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

/** `silenceMs` in `NetworkLimits.kt`. */
const SILENCE_MS = 60_000;
const FIVE_MINUTES = 5 * 60;

let folder: ReturnType<typeof phoneFolder>;
let roll: CameraRoll;
let cloud: FakeCloud;
let phone: MobileNode;
let photos: OpenAppSync | null = null;
let computerClock: ReturnType<typeof createHLCClock>;
/** What each exchange on Drive's channel said to the member, in order: null for nothing. */
let messages: (string | null)[];

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  folder = phoneFolder();
  roll = cameraRoll([]);
  cloud = fakeCloud();
  messages = [];
  computerClock = createHLCClock({ nodeId: "computer" });
});
afterEach(async () => {
  photos?.close();
  photos = null;
  vi.useRealTimers();
  await phone.close();
  folder.remove();
  vi.restoreAllMocks();
});

async function openLibrary(): Promise<void> {
  phone = await openPhone({ databasePath: folder.uri, roll, cloud: cloud.connect() });
  const syncDrive = phone.syncDrive.bind(phone);
  phone.syncDrive = async (options) => {
    try {
      const result = await syncDrive(options);
      if (!options?.signal?.aborted) messages.push(result?.stalled ? "stalled" : null);
      return result;
    } catch (err) {
      messages.push((err as Error).message);
      throw err;
    }
  };
  vi.useFakeTimers();
}

function keepOpen(network: NetworkSnapshot = WIFI): void {
  photos = openPhotos(phone, { network: () => network });
  photos.enter();
}

/** The network client gives up on a request that went silent. */
const givesUp = async (): Promise<never> => {
  await new Promise((resolve) => setTimeout(resolve, SILENCE_MS));
  throw new Error("fetch failed: timeout");
};

/** Photo `n` from the computer, small enough that the phone takes its file. */
async function addFromComputer(n: number): Promise<DataRecord> {
  const record = createDataRecord(
    {
      type: "image/jpeg",
      originAppId: "photos",
      contentHash: photoHash(n),
      objectStorageKey: `common-data/image/from-the-computer-${n}`,
      mimeType: "image/jpeg",
      sizeBytes: photoBytes(n).length,
      originalFilename: `IMG_${n}.jpg`,
      fidelity: 1_000,
    },
    computerClock,
  );
  await cloud.database.put(record);
  await cloud.storage.put(record.objectStorageKey!, photoBytes(n));
  return record;
}

/**
 * The cloud's files as the phone downloads them. `answer` decides each request:
 * the file, half of it and then silence, or no byte at all. Returns the keys
 * that the phone asked for.
 */
function downloads(answer: (key: string, attempt: number) => "whole" | "half" | "silent", takesMs = 100): string[] {
  const asked: string[] = [];
  const getStream = cloud.storage.getStream.bind(cloud.storage);
  cloud.storage.getStream = async (...args) => {
    const [key] = args;
    asked.push(key);
    const kind = answer(key, asked.filter((k) => k === key).length);
    if (kind === "silent") return givesUp();
    await new Promise((resolve) => setTimeout(resolve, takesMs));
    if (kind === "whole") return getStream(...args);
    const { data } = (await cloud.storage.get(key))!;
    return new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(data.slice(0, data.length / 2)),
      pull: () => givesUp(),
    });
  };
  return asked;
}

const idsOf = (records: readonly DataRecord[]) => new Set(records.map(({ id }) => id));
const grid = async () => new Set(await photosInGrid(phone));
const syncLine = () => describeUploads(phone.uploads!.stats());

describe("a download that gets no answer", () => {
  beforeEach(openLibrary);

  it("keeps a photo that comes after it out of the grid for less than five minutes (PHOTOS-MOBSYNC-475)", async () => {
    const first = await addFromComputer(1);
    downloads((key, attempt) => (key === first.objectStorageKey && attempt === 1 ? "silent" : "whole"));
    keepOpen();
    await pass(5);
    const later = await addFromComputer(2);
    await pass(FIVE_MINUTES);
    expect(await grid()).toEqual(idsOf([first, later]));
    // The same sync tried again and got the file, so the member reads of no error.
    expect(new Set(messages)).toEqual(new Set([null]));
  });

  it("brings a photo whole whose file stopped halfway (PHOTOS-MOBSYNC-476)", async () => {
    const photo = await addFromComputer(1);
    downloads((_key, attempt) => (attempt === 1 ? "half" : "whole"));
    keepOpen();
    await pass(30);
    expect(await grid()).toEqual(new Set());
    await pass(FIVE_MINUTES);
    expect(await grid()).toEqual(idsOf([photo]));
    expect((await phone.objectStorage.get(photo.objectStorageKey!))!.data).toEqual(photoBytes(1));
    expect([...roll.files.keys()].filter((path) => path.endsWith(".partial"))).toEqual([]);
  });

  it("lets the other files of its sync arrive meanwhile", async () => {
    const stuck = await addFromComputer(1);
    const others = [];
    for (let n = 2; n < 12; n += 1) others.push(await addFromComputer(n));
    downloads((key) => (key === stuck.objectStorageKey ? "silent" : "whole"));
    keepOpen();
    await pass(30);
    expect(await grid()).toEqual(idsOf(others));
  });

  it("starts again on mobile data only while the member's own sync brings other files", async () => {
    const stuck = await addFromComputer(1);
    for (let n = 2; n < 12; n += 1) await addFromComputer(n);
    const asked = downloads((key) => (key === stuck.objectStorageKey ? "silent" : "whole"));
    const tries = () => asked.filter((key) => key === stuck.objectStorageKey).length;
    keepOpen(MOBILE_DATA);
    await pass(2);
    expect(asked).toEqual([]);
    void photos!.request("button");
    await pass(3 * 60);
    expect(tries()).toBe(2);
    await pass(30 * 60);
    expect(tries()).toBe(2);
  });

  it("starts again on Wi-Fi only after a minute of silence", async () => {
    await addFromComputer(1);
    const startedAt: number[] = [];
    downloads(() => {
      startedAt.push(Date.now());
      return "silent";
    });
    keepOpen();
    await pass(10 * 60);
    expect(startedAt.length).toBeGreaterThan(2);
    for (const [i, at] of startedAt.slice(1).entries()) expect(at - startedAt[i]!).toBeGreaterThanOrEqual(SILENCE_MS);
  });

  it("lets a second look at the photo start a new download (PHOTOS-MOB-483)", async () => {
    const photo = await addFromComputer(1);
    keepOpen(MOBILE_DATA);
    await pass(5);
    photos!.leave();
    const asked = downloads((_key, attempt) => (attempt === 1 ? "silent" : "whole"));
    const record = (await phone.databaseAdapter.get(photo.id)) as DataRecord;
    const first = phone.fetchBlob(record);
    await pass(2 * 60);
    expect(await first).toBe(false);
    const second = phone.fetchBlob(record);
    await pass(1);
    expect(await second).toBe(true);
    expect(asked).toHaveLength(2);
  });

  it("holds back no other photo after the member left and came back (PHOTOS-MOBSYNC-481)", async () => {
    const all: DataRecord[] = [];
    for (let n = 1; n <= 40; n += 1) all.push(await addFromComputer(n));
    let away = false;
    downloads(() => (away ? "silent" : "whole"), 5_000);
    keepOpen();
    await pass(12);
    const before = (await grid()).size;
    expect(before).toBeLessThan(all.length);
    // The requests that go out while the phone falls asleep reach nobody.
    away = true;
    await pass(5);
    photos!.leave();
    // The lock stops the app, so no time passes for it.
    away = false;
    photos!.enter();
    await pass(FIVE_MINUTES);
    expect(await grid()).toEqual(idsOf(all));
  });
});

describe("a connection that carries nothing for a while and then works again", () => {
  beforeEach(openLibrary);

  it("brings the photo by a second download after two minutes (PHOTOS-MOBSYNC-484)", async () => {
    const photo = await addFromComputer(1);
    let online = false;
    const asked = downloads((_key, attempt) => (attempt === 1 ? "half" : online ? "whole" : "silent"));
    keepOpen();
    await pass(2 * 60);
    expect(await grid()).toEqual(new Set());
    online = true;
    await pass(FIVE_MINUTES);
    expect(await grid()).toEqual(idsOf([photo]));
    expect((await phone.objectStorage.get(photo.objectStorageKey!))!.data).toEqual(photoBytes(1));
    expect(asked.length).toBeGreaterThan(1);
  });

  it("holds back the waiting photos for less than five minutes after an outage of twenty (PHOTOS-MOBSYNC-482)", async () => {
    const all: DataRecord[] = [];
    for (let n = 1; n <= 200; n += 1) all.push(await addFromComputer(n));
    let online = true;
    downloads(() => (online ? "whole" : "silent"), 1_000);
    const query = cloud.database.querySince.bind(cloud.database);
    cloud.database.querySince = async (...args) => (online ? query(...args) : givesUp());
    keepOpen();
    await pass(10);
    online = false;
    await pass(20 * 60);
    const before = (await photosInGrid(phone)).length;
    online = true;
    await pass(FIVE_MINUTES);
    expect((await photosInGrid(phone)).length).toBeGreaterThan(before);
  });
});

describe("an upload whose answer gets lost", () => {
  beforeEach(openLibrary);

  async function takePhoto(n: number): Promise<void> {
    roll.take(n);
    await importRoll(phone, roll);
  }

  it("goes up once, and the member's computer shows the photo once (PHOTOS-MOBSYNC-479)", async () => {
    let sent = 0;
    const putStream = cloud.storage.putStream.bind(cloud.storage);
    cloud.storage.putStream = async (...args) => {
      sent += 1;
      await putStream(...args);
      if (sent === 1) await givesUp();
    };
    await takePhoto(20);
    keepOpen();
    await pass(30);
    expect(syncLine()).toMatch(/^Uploading 1 file/);
    await pass(FIVE_MINUTES - 30);
    expect(syncLine()).toBeNull();
    expect(sent).toBe(1);
    vi.useRealTimers();
    expect(await photosOnComputer(cloud)).toEqual([photoHash(20)]);
  });

  it("goes up although the cloud's answer to the question before it got lost", async () => {
    const has = cloud.storage.has.bind(cloud.storage);
    let asked = 0;
    cloud.storage.has = async (...args) => {
      asked += 1;
      return asked === 1 ? givesUp() : has(...args);
    };
    await takePhoto(20);
    keepOpen();
    await pass(FIVE_MINUTES);
    expect(await cloud.holds(20)).toBe(true);
  });
});
