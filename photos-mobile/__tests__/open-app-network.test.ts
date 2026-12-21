/**
 * An open Photos whose phone joins or leaves Wi-Fi: what it uploads, and which
 * photos its grid shows. The real owner of the open app's schedule runs over
 * the real node and a cloud in the same process, and only the network is
 * scripted. `open-app-sync.test.ts` covers the schedule's own rules.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDataRecord, createHLCClock, type DataRecord } from "@starkeep/protocol-primitives";
import type { MobileNode } from "../src/node";
import { describeUploads } from "../src/ui/upload-text";
import type { NetworkSnapshot } from "../src/work/device-state";
import type { OpenAppSync } from "../src/work/open-app-sync";
import { MOBILE_DATA, NO_NETWORK, openPhotos, pass, photosInGrid, WIFI } from "./helpers/open-photos";
import {
  cameraRoll,
  fakeCloud,
  importRoll,
  openPhone,
  phoneFolder,
  photoBytes,
  photoHash,
  type CameraRoll,
  type FakeCloud,
} from "./helpers/phone";

let folder: ReturnType<typeof phoneFolder>;
let roll: CameraRoll;
let cloud: FakeCloud;
let phone: MobileNode;
let photos: OpenAppSync | null = null;
let network: NetworkSnapshot;
let computerClock: ReturnType<typeof createHLCClock>;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  folder = phoneFolder();
  roll = cameraRoll([]);
  cloud = fakeCloud();
  computerClock = createHLCClock({ nodeId: "computer" });
  phone = await openPhone({ databasePath: folder.uri, roll, cloud: cloud.connect() });
  vi.useFakeTimers();
});
afterEach(async () => {
  photos?.close();
  photos = null;
  vi.useRealTimers();
  await phone.close();
  folder.remove();
  vi.restoreAllMocks();
});

/** The member opens Photos and keeps it open on this network. */
function keepOpen(on: NetworkSnapshot): void {
  network = on;
  photos = openPhotos(phone, { network: () => network });
  photos.enter();
}

/** The phone changes networks, and Android says so or does not. */
function move(to: NetworkSnapshot, android: "reports it" | "stays silent"): void {
  network = to;
  if (android === "reports it") void photos!.onNetwork(to);
}

async function takePhotos(numbers: readonly number[]): Promise<void> {
  numbers.forEach((n) => roll.take(n));
  await importRoll(phone, roll);
}

/** What the Sync section in Settings says about the files. */
const syncLine = () => describeUploads(phone.uploads!.stats());

/** Each upload takes three seconds, and ends in an error while `connection.lost` is set. */
function slowUploads(): { lost: boolean } {
  const connection = { lost: false };
  const putStream = cloud.storage.putStream.bind(cloud.storage);
  cloud.storage.putStream = async (...args) => {
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    if (connection.lost) throw new Error("the connection was reset");
    return putStream(...args);
  };
  return connection;
}

/** Photo `n` from the computer, `longEdge` pixels long, in the cloud with its original and no preview. */
async function addFromComputer(n: number, longEdge = 1_000): Promise<DataRecord> {
  const original = createDataRecord(
    {
      type: "image/jpeg",
      originAppId: "photos",
      contentHash: photoHash(n),
      objectStorageKey: `common-data/image/from-the-computer-${n}`,
      mimeType: "image/jpeg",
      sizeBytes: photoBytes(n).length,
      originalFilename: `IMG_${n}.jpg`,
      fidelity: longEdge,
    },
    computerClock,
  );
  await cloud.database.put(original);
  await cloud.storage.put(original.objectStorageKey!, photoBytes(n));
  return original;
}

/** Each download takes ten seconds. Returns the keys of the files that the phone asked for. */
function slowDownloads(): string[] {
  const asked: string[] = [];
  const getStream = cloud.storage.getStream.bind(cloud.storage);
  cloud.storage.getStream = async (...args) => {
    asked.push(args[0]);
    await new Promise((resolve) => setTimeout(resolve, 10_000));
    return getStream(...args);
  };
  return asked;
}

const FROM_COMPUTER = Array.from({ length: 24 }, (_, i) => i + 100);

describe("a phone that leaves Wi-Fi with Photos open", () => {
  async function leavesWifi(android: "reports it" | "stays silent"): Promise<void> {
    slowUploads();
    await takePhotos(Array.from({ length: 100 }, (_, i) => i + 20));
    keepOpen(WIFI);
    await pass(10);
    expect(syncLine()).toMatch(/^Uploading \d+ files/);

    move(MOBILE_DATA, android);
    // Within 30 seconds, and a file on its way may still finish.
    await pass(32);
    const remaining = syncLine();
    expect(remaining).toMatch(/^\d+ files \(.*\) to upload on Wi-Fi$/);
    await pass(5 * 60);
    expect(syncLine()).toBe(remaining);
  }

  it("sends no more waiting files over mobile data (PHOTOS-MOB-430)", () => leavesWifi("reports it"));
  it("sends none either when Android reports no network change", () => leavesWifi("stays silent"));

  async function leavesWifiDuringDownloads(
    android: "reports it" | "stays silent",
    { taps = false }: { taps?: boolean } = {},
  ): Promise<void> {
    if (taps) {
      keepOpen(WIFI);
      await pass(5);
    }
    const originals: DataRecord[] = [];
    for (const n of FROM_COMPUTER) originals.push(await addFromComputer(n));
    const asked = slowDownloads();
    if (taps) void photos!.request("button");
    else keepOpen(WIFI);
    await pass(15);
    expect(asked.length).toBeGreaterThan(0);

    const late = await addFromComputer(1);
    move(MOBILE_DATA, android);
    // Without a report, the next look at the network finds the change.
    if (android === "stays silent") await pass(20);
    const askedOnWifi = [...asked];
    expect(askedOnWifi.length).toBeLessThan(FROM_COMPUTER.length);
    // The files on their way finish, and what the cloud holds besides files arrives.
    await pass(12);
    expect(await phone.databaseAdapter.get(late.id)).not.toBeNull();
    await pass(5 * 60);
    expect(asked).toEqual(askedOnWifi);

    move(WIFI, android);
    await pass(2 * 60 + 30);
    expect(new Set(await photosInGrid(phone))).toEqual(new Set([...originals, late].map(({ id }) => id)));
    expect(asked).toHaveLength(FROM_COMPUTER.length + 1);
  }

  it("downloads no more files over mobile data, and the rest on Wi-Fi (PHOTOS-MOBSYNC-450)", () =>
    leavesWifiDuringDownloads("reports it"));
  it("downloads none either when Android reports no network change", () => leavesWifiDuringDownloads("stays silent"));

  it("downloads no more files of a sync that the member tapped for on Wi-Fi (PHOTOS-MOBSYNC-451)", () =>
    leavesWifiDuringDownloads("reports it", { taps: true }));

  it("still loads the photo that the member looks at while the last files finish", async () => {
    for (const n of FROM_COMPUTER) await addFromComputer(n);
    const asked = slowDownloads();
    keepOpen(WIFI);
    await pass(15);
    move(MOBILE_DATA, "reports it");
    await pass(1);
    const { records } = await phone.databaseAdapter.query({ limit: 100 });
    const waiting = records.find((record) => !asked.includes(record.objectStorageKey!))!;
    const loaded = phone.fetchBlob(waiting);
    await pass(12);
    expect(await loaded).toBe(true);
  });

  it("goes on with the files of a sync that the member tapped for on mobile data", async () => {
    for (const n of FROM_COMPUTER) await addFromComputer(n);
    const asked = slowDownloads();
    keepOpen(MOBILE_DATA);
    await pass(2);
    expect(asked).toEqual([]);
    void photos!.request("button");
    await pass(45);
    // Mobile data that comes and goes is no reason to stop what the member asked for.
    move(NO_NETWORK, "reports it");
    move(MOBILE_DATA, "reports it");
    await pass(60);
    expect(asked).toHaveLength(FROM_COMPUTER.length);
  });
});

describe("a phone that joins Wi-Fi with Photos open", () => {
  async function joinsWifi(android: "reports it" | "stays silent"): Promise<void> {
    // The phone leaves Wi-Fi before the first of three files is through.
    const connection = slowUploads();
    await takePhotos([20, 21, 22]);
    keepOpen(WIFI);
    await pass(2);
    connection.lost = true;
    move(MOBILE_DATA, "reports it");
    await pass(60);
    connection.lost = false;
    expect(syncLine()).toMatch(/^3 files \(.*\) to upload on Wi-Fi$/);

    move(WIFI, android);
    const lines = new Set<string | null>();
    for (let second = 0; second < 32; second += 1) {
      await pass(1);
      lines.add(syncLine());
    }
    expect([...lines]).toContainEqual(expect.stringMatching(/^Uploading 3 files/));
    await pass(30);
    for (const n of [20, 21, 22]) expect(await cloud.holds(n)).toBe(true);
  }

  it("starts to upload the waiting files (PHOTOS-MOB-431)", () => joinsWifi("reports it"));
  it("starts to upload them when Android reports no network change", () => joinsWifi("stays silent"));

  /** A photo from the computer whose previews never reached the cloud, `longEdge` pixels long. */
  async function showsThePhoto(android: "reports it" | "stays silent", longEdge = 1_000): Promise<void> {
    const original = await addFromComputer(1, longEdge);
    keepOpen(MOBILE_DATA);
    for (let minute = 0; minute < 5; minute += 1) {
      await pass(60);
      expect(await photosInGrid(phone)).toEqual([]);
    }
    // The phone knows of the photo and waits for its file.
    expect(await phone.databaseAdapter.get(original.id)).not.toBeNull();

    move(WIFI, android);
    await pass(32);
    expect(await photosInGrid(phone)).toEqual([original.id]);
  }

  it("shows a photo that has no preview in the cloud, and not before (PHOTOS-MOBSYNC-041)", () =>
    showsThePhoto("reports it"));
  it("shows it when Android reports no network change", () => showsThePhoto("stays silent"));
  // STA-439: the phone never downloads the original of a photo larger than the
  // previews it keeps, even while the cloud holds no preview of it, so a
  // camera's photo stays off the grid on Wi-Fi too.
  it.fails("shows a photo of a camera's size that has no preview in the cloud (PHOTOS-MOBSYNC-041)", () =>
    showsThePhoto("reports it", 4_032));
});
