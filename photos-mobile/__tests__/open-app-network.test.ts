/**
 * An open Photos whose phone joins or leaves Wi-Fi: what it uploads, and which
 * photos its grid shows. The real owner of the open app's schedule runs over
 * the real node and a cloud in the same process, and only the network is
 * scripted. `open-app-sync.test.ts` covers the schedule's own rules.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDataRecord, createHLCClock } from "@starkeep/protocol-primitives";
import { readPages } from "../src/library-pages";
import type { MobileNode } from "../src/node";
import { describeUploads } from "../src/ui/upload-text";
import { readPhoneConditions, type NetworkSnapshot } from "../src/work/device-state";
import { createOpenAppSync, type OpenAppSync } from "../src/work/open-app-sync";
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

const WIFI: NetworkSnapshot = { type: "WIFI", isConnected: true, isInternetReachable: true };
const MOBILE_DATA: NetworkSnapshot = { type: "CELLULAR", isConnected: true, isInternetReachable: true };

let folder: ReturnType<typeof phoneFolder>;
let roll: CameraRoll;
let cloud: FakeCloud;
let phone: MobileNode;
let photos: OpenAppSync | null = null;
let network: NetworkSnapshot;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  folder = phoneFolder();
  roll = cameraRoll([]);
  cloud = fakeCloud();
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
  photos = createOpenAppSync({
    node: phone,
    exchange: (channel, request) => (channel === "photos" ? phone.syncPhotos(request) : phone.syncDrive(request)),
    readConditions: (event) =>
      readPhoneConditions(
        {
          network: { getNetworkState: async () => network, getIpAddress: async () => "10.0.0.7" },
          disk: { readDisk: () => ({ availableBytes: 50, totalBytes: 100 }) },
          power: { getPowerState: async () => ({ batteryLevel: 0.8, batteryState: 1, lowPowerMode: false }) },
        },
        event,
      ),
    retryMissingFiles: () => undefined,
  });
  photos.enter();
}

/** The phone changes networks, and Android says so or does not. */
function move(to: NetworkSnapshot, android: "reports it" | "stays silent"): void {
  network = to;
  if (android === "reports it") void photos!.onNetwork(to);
}

/** Time passes with Photos open, a second at a time. */
async function pass(seconds: number): Promise<void> {
  for (let i = 0; i < seconds; i += 1) await vi.advanceTimersByTimeAsync(1_000);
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
    const original = createDataRecord(
      {
        type: "image/jpeg",
        originAppId: "photos",
        contentHash: photoHash(1),
        objectStorageKey: "common-data/image/from-the-computer",
        mimeType: "image/jpeg",
        sizeBytes: photoBytes(1).length,
        originalFilename: "IMG_0001.jpg",
        fidelity: longEdge,
      },
      createHLCClock({ nodeId: "computer" }),
    );
    await cloud.database.put(original);
    await cloud.storage.put(original.objectStorageKey!, photoBytes(1));
    /** The photos in the grid. A blurred preview counts. */
    const grid = async () => {
      const { items } = await readPages(
        { database: phone.databaseAdapter, objectStorage: phone.objectStorage, aliases: phone.mediaAliases },
        { limit: 50, grid: { tileSize: 120, devicePixelRatio: 3 }, cursor: null, wanted: 50, maxPages: 5 },
      );
      return items.map((item) => item.record.id);
    };

    keepOpen(MOBILE_DATA);
    for (let minute = 0; minute < 5; minute += 1) {
      await pass(60);
      expect(await grid()).toEqual([]);
    }
    // The phone knows of the photo and waits for its file.
    expect(await phone.databaseAdapter.get(original.id)).not.toBeNull();

    move(WIFI, android);
    await pass(32);
    expect(await grid()).toEqual([original.id]);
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
