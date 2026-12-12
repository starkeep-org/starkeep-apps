/**
 * A phone and a cloud on different sync versions, and a cloud in the middle of
 * its update (STA-295), through the whole node.
 *
 * `helpers/phone.ts` runs both on this build's version. A cloud or a phone of
 * release 1 is on {@link RELEASE_1}, and one of a later release on {@link NEXT}.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SYNC_PROTOCOL_VERSION,
  SYNC_VERSION_HEADER,
  withMobileKeySignature,
  withUserToken,
  type DataRecord,
} from "@starkeep/protocol-primitives";
import { createHttpSyncTransport, HttpObjectStorageAdapter } from "@starkeep/sync-engine";
import type { MobileNode } from "../src/node";
import type { DeviceState } from "../src/work/job-graph";
import { runWorkTick } from "../src/work/tick";
import { CloudUnansweredError, VERSION_POLL_MS } from "../src/work/version-gate";
import {
  cameraRoll,
  fakeCloud,
  importRoll,
  openPhone,
  phoneFolder,
  photoHash,
  photoHashes,
  photosOnComputer,
  shownPhotos,
  type CameraRoll,
  type FakeCloud,
} from "./helpers/phone";

const RELEASE_1 = 1;
const CURRENT = SYNC_PROTOCOL_VERSION;
const NEXT = CURRENT + 1;

let folder: ReturnType<typeof phoneFolder>;
let roll: CameraRoll;
let cloud: FakeCloud;
let phone: MobileNode | null = null;

/** Open Photos on the phone, at a sync version. */
async function launch(version: number = CURRENT): Promise<MobileNode> {
  await phone?.close();
  phone = await openPhone({ databasePath: folder.uri, roll, cloud: cloud.connect(version) });
  return phone;
}

/** Take photo `n` and let the open app notice it. */
async function takePhoto(node: MobileNode, n: number): Promise<void> {
  roll.take(n);
  await importRoll(node, roll);
}

/** What the open app does twice a minute. */
async function foregroundPass(node: MobileNode): Promise<void> {
  await node.sync({ trigger: "timer" });
  await node.uploads!.start();
}

const uploaded = (n: number) => vi.waitFor(async () => expect(await cloud.holds(n)).toBe(true), { timeout: 5_000 });

/** A minute passes, so the next sync asks the cloud again. */
function aMinuteLater(): void {
  const now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now + VERSION_POLL_MS);
}

beforeEach(() => {
  folder = phoneFolder();
  roll = cameraRoll([]);
  cloud = fakeCloud();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await phone?.close();
  phone = null;
  folder.remove();
});

describe("sync versions that differ", () => {
  it("name the cloud when the phone is newer, and hold nothing on the phone back (PHOTOS-MOBSYNC-053)", async () => {
    cloud.state.health.version = RELEASE_1;
    const node = await launch(RELEASE_1);
    await takePhoto(node, 1);
    await node.sync();
    await node.uploads!.drain();
    cloud.state.requests = 0;

    const updated = await launch();
    await updated.syncVersion!.check();
    expect(updated.syncVersion!.state()).toMatchObject({ open: false, update: "cloud" });
    await takePhoto(updated, 2);
    expect(await updated.sync()).toBeNull();
    expect(await shownPhotos(updated)).toEqual(photoHashes([1, 2]));
    // Nothing with the new version's keys reached the old cloud.
    expect(cloud.state.requests).toBe(0);
  });

  it("name Photos when the cloud is newer, and hold nothing on the phone back (PHOTOS-MOBSYNC-054)", async () => {
    cloud.state.health.version = NEXT;
    const node = await launch();
    await node.syncVersion!.check();
    expect(node.syncVersion!.state()).toMatchObject({ open: false, update: "device" });
    await takePhoto(node, 1);
    expect(await node.sync()).toBeNull();
    expect(await shownPhotos(node)).toEqual(photoHashes([1]));
    expect(cloud.state.requests).toBe(0);
  });

  it("send the photos taken meanwhile once the cloud updates, with Photos left open (PHOTOS-MOBSYNC-055)", async () => {
    cloud.state.health.version = RELEASE_1;
    const node = await launch();
    await foregroundPass(node);
    await takePhoto(node, 1);
    await foregroundPass(node);
    const states: boolean[] = [];
    node.syncVersion!.onChange((state) => states.push(state.open));

    cloud.state.health.version = CURRENT;
    aMinuteLater();
    await foregroundPass(node);
    expect(states).toEqual([true]);
    await uploaded(1);
    expect(await photosOnComputer(cloud)).toEqual(photoHashes([1]));
  });

  it("send the photos taken meanwhile once Photos updates (PHOTOS-MOBSYNC-055)", async () => {
    const node = await launch(RELEASE_1);
    await takePhoto(node, 1);
    expect(await node.sync()).toBeNull();

    const updated = await launch();
    await updated.sync();
    await updated.uploads!.drain();
    expect(updated.syncVersion!.state().open).toBe(true);
    expect(await photosOnComputer(cloud)).toEqual(photoHashes([1]));
  });

  it("send an album made meanwhile, with its photo, once the versions match", async () => {
    const node = await launch();
    await takePhoto(node, 1);
    await node.sync();
    cloud.state.health.version = NEXT;
    await node.syncVersion!.check();

    const [photo] = (await node.databaseAdapter.query({ limit: 1 })).records;
    const album = await node.albums.create("Trip");
    await node.albums.add(album.id, [photo!.id]);
    expect((await node.albums.members(album.id)).map((r) => r.id)).toEqual([photo!.id]);

    cloud.state.health.version = CURRENT;
    aMinuteLater();
    await node.sync({ trigger: "timer" });

    const other = phoneFolder();
    const tablet = await openPhone({
      databasePath: other.uri,
      roll: cameraRoll([]),
      cloud: cloud.connect(),
      more: { nodeId: "tablet" },
    });
    try {
      await tablet.sync();
      expect((await tablet.albums.list()).map((a) => a.title)).toEqual(["Trip"]);
      expect((await tablet.albums.members(album.id)).map((r) => r.contentHash)).toEqual([photoHash(1)]);
    } finally {
      await tablet.close();
      other.remove();
    }
  });

  it("hold every path that syncs, and leave each queue as it was", async () => {
    const node = await launch();
    await takePhoto(node, 1);
    await node.sync();
    const waiting = node.uploads!.stats().queued;
    const record = (await node.databaseAdapter.query({ limit: 1 })).records[0]!;

    cloud.state.health.version = NEXT;
    await node.syncVersion!.check();
    cloud.state.requests = 0;
    expect(await node.sync()).toBeNull();
    expect(await node.sync({ downloadFiles: false, trigger: "timer" })).toBeNull();
    expect(await node.syncPhotos()).toBeNull();
    expect(await node.exchange()).toBeNull();
    expect(await node.verify()).toBeNull();
    expect(await node.acquireQueued()).toBeNull();
    expect(await node.fetchBlob(record)).toBe(false);
    await node.uploads!.start();
    expect(node.uploads!.stats().state).toBe("stopped");
    expect((await node.uploads!.drain()).queued).toEqual(waiting);
    expect(cloud.state.requests).toBe(0);
  });

  it.each(["sync", "syncPhotos", "exchange", "verify"] as const)(
    "that the cloud's refusal reports read like the cloud's own answer: %s",
    async (path) => {
      const node = await launch();
      await node.syncVersion!.check();
      // The cloud updated since the phone last asked.
      cloud.state.health.version = NEXT;
      const result = path === "sync" ? await node.sync({ trigger: "timer" }) : await node[path]();
      expect(result).toBeNull();
      expect(node.syncVersion!.state()).toMatchObject({ open: false, update: "device" });
      if (path === "sync") expect(node.syncTrace(1)[0]!.stopReason).toMatch(/sync version 2.*uses 3/);
    },
  );

  it("stop uploads that run, keep their files queued, and let the next pass start them again", async () => {
    const node = await launch();
    await foregroundPass(node);
    expect(node.uploads!.stats().state).toBe("running");

    cloud.state.health.version = NEXT;
    await node.syncVersion!.check();
    expect(node.uploads!.stats().state).toBe("stopped");
    await takePhoto(node, 1);
    await foregroundPass(node);
    expect(node.uploads!.stats().state).toBe("stopped");

    cloud.state.health.version = CURRENT;
    aMinuteLater();
    await foregroundPass(node);
    expect(node.uploads!.stats().state).toBe("running");
    await uploaded(1);
    node.uploads!.stop();
  });

  it("end a background window's uploads, and keep their files queued", async () => {
    const node = await launch();
    await takePhoto(node, 1);
    await node.sync();
    // An upload that does not end by itself.
    const put = vi.spyOn(cloud.storage, "putStream").mockImplementation(() => new Promise(() => undefined));
    const draining = node.uploads!.drain();
    await vi.waitFor(() => expect(put).toHaveBeenCalled());

    cloud.state.health.version = NEXT;
    await node.syncVersion!.check();
    expect((await draining).queued.full.count).toBe(1);
  });

  it("are what a background window reports, instead of a missing cloud", async () => {
    cloud.state.health.version = NEXT;
    const node = await launch();
    const device: DeviceState = {
      hasNetwork: true,
      isUnmetered: true,
      isCharging: true,
      isStorageLow: false,
      batteryLevel: 1,
    };
    const report = await runWorkTick(
      { node, device, importRecent: async () => importRoll(node, roll), log: () => undefined },
      { deadlineMs: Date.now() + 10_000 },
    );
    for (const job of ["sync-metadata", "push-blobs", "fetch-blobs"]) {
      expect(report.outcomes.find((outcome) => outcome.job === job)).toMatchObject({
        ran: true,
        detail: "sync versions differ: this phone 2, the cloud 3",
      });
    }
  });
});

describe("a cloud that is upgrading", () => {
  async function takesAPhotoMeanwhile(health: number | undefined): Promise<void> {
    const node = await launch();
    await foregroundPass(node);
    cloud.state.upgrading = true;
    cloud.state.health.instead = health;
    await takePhoto(node, 1);
    await expect(node.sync({ trigger: "timer" })).rejects.toThrow(/503/);
    aMinuteLater();
    await expect(node.sync({ trigger: "timer" })).rejects.toThrow(/503/);
    expect(node.syncVersion!.state().open).toBe(true);
    expect(await shownPhotos(node)).toEqual([photoHash(1)]);

    cloud.state.upgrading = false;
    cloud.state.health.instead = undefined;
    await foregroundPass(node);
    await uploaded(1);
    node.uploads!.stop();
    expect(await photosOnComputer(cloud)).toEqual([photoHash(1)]);
  }

  it("shows no version difference, and gets the photo afterwards with Photos left open (PHOTOS-MOBSYNC-056)", () =>
    takesAPhotoMeanwhile(undefined));

  it("shows none either when its health route is busy too", () => takesAPhotoMeanwhile(503));
});

describe("a cloud that has not answered yet", () => {
  it("gets no sync, and the sync says why", async () => {
    cloud.state.health.instead = "offline";
    const node = await launch();
    await takePhoto(node, 1);
    await expect(node.sync()).rejects.toThrow(CloudUnansweredError);
    await expect(node.uploads!.start()).rejects.toThrow(CloudUnansweredError);
    expect(node.uploads!.stats().state).toBe("stopped");
    expect(cloud.state.requests).toBe(0);
    expect(node.syncTrace(1)[0]!.stopReason).toBe("error: Photos cannot reach the cloud.");
    expect(await shownPhotos(node)).toEqual([photoHash(1)]);

    cloud.state.health.instead = undefined;
    await node.sync();
    await node.uploads!.drain();
    expect(await cloud.holds(1)).toBe(true);
  });

  it("still sends a photo that somebody opens, without waiting for the check", async () => {
    const sender = await launch();
    await takePhoto(sender, 1);
    await sender.sync();
    await sender.uploads!.drain();
    const record: DataRecord = (await sender.databaseAdapter.query({ limit: 1 })).records[0]!;

    const other = phoneFolder();
    cloud.state.health.instead = "offline";
    const viewer = await openPhone({ databasePath: other.uri, roll: cameraRoll([]), cloud: cloud.connect() });
    try {
      await viewer.databaseAdapter.put(record);
      expect(await viewer.fetchBlob(record)).toBe(true);
    } finally {
      await viewer.close();
      other.remove();
    }
  });
});

describe("an app that leaves the foreground", () => {
  it("starts no uploads when the cloud's answer comes afterwards", async () => {
    const node = await launch();
    const starting = node.uploads!.start();
    node.uploads!.stop();
    await starting;
    expect(node.uploads!.stats().state).toBe("stopped");
  });
});

describe("a member who signs out", () => {
  it("leaves no uploads behind on the closed library, not even a start that waits for the cloud's answer", async () => {
    const node = await launch();
    await node.sync();
    let answer!: () => void;
    cloud.state.health.hold = new Promise((resolve) => (answer = resolve));
    const started = vi.spyOn(node.engine!.uploader, "start");
    const checking = node.syncVersion!.check();
    const starting = node.uploads!.start();

    await node.close();
    phone = null;
    answer();
    await Promise.all([checking, starting]);
    expect(started).not.toHaveBeenCalled();
  });

  it("stops the uploads that run", async () => {
    const node = await launch();
    await foregroundPass(node);
    const states: string[] = [];
    node.uploads!.onChange((stats) => states.push(stats.state));
    await node.close();
    phone = null;
    expect(states.at(-1)).toBe("stopped");
  });
});

describe("a phone with no cloud", () => {
  it("has no version to compare", async () => {
    phone = await openPhone({ databasePath: folder.uri, roll });
    expect(phone.syncVersion).toBeNull();
    expect(await phone.sync()).toBeNull();
  });
});

describe("the requests that sync", () => {
  it("carry the phone's version through the token and the signature, on the sync and the file routes", async () => {
    const channel = "https://d1.cloudfront.net/apps/starkeep-drive";
    const seen: { path: string; headers: Headers }[] = [];
    const network = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      seen.push({ path: String(input).replace(channel, ""), headers: new Headers(init?.headers) });
      return new Response("{}", { status: 503 });
    }) as typeof globalThis.fetch;
    // As `platform.ts` builds a channel's fetch.
    const signed = withUserToken(
      withMobileKeySignature(network, channel, { keyId: async () => "key-1", sign: async () => "c2ln" }),
      channel,
      { current: async () => "token" },
    );
    const transport = createHttpSyncTransport({ baseUrl: channel, fetch: signed, syncVersion: 2 });
    const files = new HttpObjectStorageAdapter({ baseUrl: `${channel}/files`, fetch: signed, syncVersion: 2 });
    await transport.exchange({} as never).catch(() => undefined);
    await files.has("common-data/image/1").catch(() => undefined);

    expect(seen.map((request) => request.path.split(/[/?]/)[1])).toEqual(["sync", "files"]);
    for (const { headers } of seen) {
      expect(headers.get(SYNC_VERSION_HEADER)).toBe("2");
      expect([...headers.keys()].some((name) => /token/.test(name))).toBe(true);
    }
  });
});
