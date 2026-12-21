/**
 * What the node says about each channel: that an exchange ended, whether it
 * settled, and whether the channel holds a preview that no exchange has sent.
 * The open app decides from it what its next timer tick has to ask for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHLCClock, createDataRecord, SYNC_PROTOCOL_VERSION } from "@starkeep/protocol-primitives";
import type { MobileNode, SyncChannel } from "../src/node";
import {
  cameraRoll,
  fakeCloud,
  importRoll,
  makePreviews,
  openPhone,
  phoneFolder,
  type CameraRoll,
  type FakeCloud,
} from "./helpers/phone";

const DRIVE: SyncChannel = "starkeep-drive";
const PHOTOS: SyncChannel = "photos";

let folder: ReturnType<typeof phoneFolder>;
let roll: CameraRoll;
let cloud: FakeCloud;
let phone: MobileNode;
/** Each exchange the node reported: its channel, and whether it settled. */
let ends: [SyncChannel, boolean][];

beforeEach(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  folder = phoneFolder();
  roll = cameraRoll([]);
  cloud = fakeCloud();
  phone = await openPhone({ databasePath: folder.uri, roll, cloud: cloud.connect() });
  ends = [];
  phone.onChannelEnd((channel, settled) => ends.push([channel, settled]));
});
afterEach(async () => {
  await phone.close();
  folder.remove();
  vi.restoreAllMocks();
});

const ended = (count: number) => vi.waitFor(() => expect(ends.length).toBeGreaterThanOrEqual(count));

/** A photo in the cloud, small enough for the phone to keep, whose file does not come through. */
async function photoThatDoesNotDownload(): Promise<void> {
  const record = createDataRecord(
    {
      type: "image/jpeg",
      originAppId: "photos",
      contentHash: "c".repeat(64),
      objectStorageKey: "common-data/image/unreadable",
      mimeType: "image/jpeg",
      sizeBytes: 8,
      originalFilename: "unreadable.jpg",
      fidelity: 1000,
    },
    createHLCClock({ nodeId: "computer" }),
  );
  await cloud.database.put(record);
  await cloud.storage.put(record.objectStorageKey!, new Uint8Array(8));
  cloud.storage.get = async () => {
    throw new Error("the connection was reset");
  };
}

describe("an exchange on one channel", () => {
  it("moves Drive's channel alone, under its trigger in the trace", async () => {
    const result = await phone.syncDrive({ trigger: "timer" });

    expect(result?.complete).toBe(true);
    expect(ends).toEqual([[DRIVE, true]]);
    expect(phone.syncTrace(1)[0]).toMatchObject({ trigger: "timer", stopReason: "complete" });
  });

  it("moves Photos' channel alone", async () => {
    await phone.syncPhotos({ trigger: "timer" });
    expect(ends).toEqual([[PHOTOS, true]]);
  });

  it("answers null and reports nothing on a phone with no cloud", async () => {
    const other = phoneFolder();
    const local = await openPhone({ databasePath: other.uri, roll });
    local.onChannelEnd((channel, settled) => ends.push([channel, settled]));

    expect(await local.syncDrive()).toBeNull();
    expect(await local.syncPhotos()).toBeNull();
    expect(await local.sync()).toBeNull();

    expect(ends).toEqual([]);
    await local.close();
    other.remove();
  });
});

describe("an exchange that did not settle", () => {
  it.each(["syncDrive", "syncPhotos"] as const)("is one that failed, through %s", async (path) => {
    await phone.sync();
    ends = [];
    cloud.state.upgrading = true;

    await expect(phone[path]()).rejects.toThrow(/503/);

    expect(ends).toEqual([[path === "syncDrive" ? DRIVE : PHOTOS, false]]);
  });

  it("is one that stalled", async () => {
    await photoThatDoesNotDownload();

    const result = await phone.syncDrive({ trigger: "timer" });

    expect(result?.stalled).toBe(true);
    expect(ends).toEqual([[DRIVE, false]]);
  });

  it("is one that the sync version held back, on each channel, with one question to the cloud", async () => {
    await phone.sync();
    ends = [];
    cloud.state.health.version = SYNC_PROTOCOL_VERSION + 1;
    const requests = cloud.state.requests;

    expect(await phone.sync({ trigger: "button" })).toBeNull();

    expect(ends).toEqual([
      [DRIVE, false],
      [PHOTOS, false],
    ]);
    expect(cloud.state.requests).toBe(requests);

    ends = [];
    expect(await phone.syncDrive()).toBeNull();
    expect(await phone.syncPhotos()).toBeNull();
    expect(ends).toEqual([
      [DRIVE, false],
      [PHOTOS, false],
    ]);
  });

  it("is one that a cloud which never answered left waiting, on each channel", async () => {
    cloud.state.health.instead = "offline";
    await expect(phone.sync()).rejects.toThrow("Photos cannot reach the cloud.");
    expect(ends).toEqual([
      [DRIVE, false],
      [PHOTOS, false],
    ]);
  });

  it("is not one that the app stopped", async () => {
    const abort = new AbortController();
    await phone.syncDrive({ signal: abort.signal, onRound: () => abort.abort() });
    await phone.sync({ signal: abort.signal });
    await phone.syncPhotos({ signal: abort.signal });
    expect(ends).toEqual([]);
  });
});

describe("an exchange that something else asked for", () => {
  it("reports each channel of a whole sync, and Photos' failure on Photos' channel alone", async () => {
    await phone.sync();
    ends = [];
    const drive = phone.engine!.sync.bind(phone.engine);
    // The cloud gets busy between the two channels.
    phone.engine!.sync = async (options) => {
      const result = await drive(options);
      cloud.state.upgrading = true;
      return result;
    };

    expect((await phone.sync())?.complete).toBe(true);

    expect(ends).toEqual([
      [DRIVE, true],
      [PHOTOS, false],
    ]);
  });

  it("reports an album's send that failed, on both channels", async () => {
    await phone.sync();
    ends = [];
    cloud.state.upgrading = true;
    phone.sendChanges();
    await ended(2);
    expect(ends).toEqual([
      [DRIVE, false],
      [PHOTOS, false],
    ]);
  });

  it("reports a new album's row, sent or not", async () => {
    await phone.sync();
    ends = [];
    await phone.albums.create("Lisbon");
    await ended(1);
    cloud.state.upgrading = true;
    await phone.albums.create("Porto");
    await ended(2);
    expect(ends).toEqual([
      [PHOTOS, true],
      [PHOTOS, false],
    ]);
  });

  it("reports a caption that did not go out", async () => {
    await phone.sync();
    ends = [];
    cloud.state.upgrading = true;
    await phone.captions.set("photo-1", "A sleeping cat");
    await ended(1);
    expect(ends).toEqual([[PHOTOS, false]]);
  });

  it("tells no listener that left", async () => {
    const heard: SyncChannel[] = [];
    const leave = phone.onChannelEnd((channel) => heard.push(channel));
    leave();
    await phone.syncDrive();
    expect(heard).toEqual([]);
  });
});

describe("a preview that the phone just made", () => {
  async function makePreview(n: number): Promise<void> {
    roll.take(n);
    await importRoll(phone, roll);
    await makePreviews(phone);
  }

  it("is owed on Drive's channel until an exchange has carried it", async () => {
    expect(phone.owesChange(DRIVE)).toBe(false);
    await makePreview(1);
    expect(phone.owesChange(DRIVE)).toBe(true);
    expect(phone.owesChange(PHOTOS)).toBe(false);

    await phone.syncPhotos();
    expect(phone.owesChange(DRIVE)).toBe(true);

    await phone.syncDrive({ downloadFiles: false });
    expect(phone.owesChange(DRIVE)).toBe(false);
  });

  it("stays owed after an exchange that failed or was stopped", async () => {
    await phone.sync();
    await makePreview(1);

    cloud.state.upgrading = true;
    await expect(phone.syncDrive()).rejects.toThrow();
    expect(phone.owesChange(DRIVE)).toBe(true);

    cloud.state.upgrading = false;
    await phone.syncDrive({ signal: { aborted: true } });
    expect(phone.owesChange(DRIVE)).toBe(true);
  });

  it("stays owed when it was made while the exchange ran", async () => {
    await makePreview(1);
    let made = false;
    await phone.syncDrive({
      onRound: () => {
        if (made) return;
        made = true;
        void phone.noteDerived(previewRecord());
      },
    });
    expect(made).toBe(true);
    expect(phone.owesChange(DRIVE)).toBe(true);

    await phone.syncDrive();
    expect(phone.owesChange(DRIVE)).toBe(false);
  });
});

function previewRecord() {
  return createDataRecord(
    {
      type: "image/avif",
      originAppId: "photos",
      contentHash: "d".repeat(64),
      objectStorageKey: "common-data/image/preview",
      mimeType: "image/avif",
      sizeBytes: 10,
      originalFilename: "preview.avif",
    },
    createHLCClock({ nodeId: "phone-a" }),
  );
}
