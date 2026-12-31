/**
 * "Create link" on a phone on mobile data: which files reach the cloud before
 * the link's address appears (PHOTOS-MOB-1086 to PHOTOS-MOB-1088).
 *
 * The real link client and the real preview step run over the real node, whose
 * open app keeps the regular uploads waiting for Wi-Fi. The cloud is a peer in
 * the same process, and the test answers its link routes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DataRecord, StarkeepId } from "@starkeep/protocol-primitives";
import type { MobileNode } from "../src/node";
import { sendLinkPreviews } from "../src/photos/link-previews";
import { createLinkClient, LINK_PREVIEW_MS, type LinkClient } from "../src/photos/public-links";
import type { OpenAppSync } from "../src/work/open-app-sync";
import { MOBILE_DATA, openPhotos, pass, WIFI } from "./helpers/open-photos";
import {
  cameraRoll,
  fakeCloud,
  importRoll,
  makePreviewsOf,
  openPhone,
  phoneFolder,
  photoHash,
  type CameraRoll,
  type FakeCloud,
} from "./helpers/phone";

let folder: ReturnType<typeof phoneFolder>;
let roll: CameraRoll;
let cloud: FakeCloud;
let phone: MobileNode;
let photos: OpenAppSync;
let links: LinkClient;
let network = MOBILE_DATA;
/** What the cloud held each time it was asked for a link. */
let heldAtLink: string[][];

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  network = MOBILE_DATA;
  heldAtLink = [];
  folder = phoneFolder();
  roll = cameraRoll([]);
  cloud = fakeCloud();
  phone = await openPhone({ databasePath: folder.uri, roll, cloud: cloud.connect() });
  vi.useFakeTimers();
  photos = openPhotos(phone, { network: () => network });
  photos.enter();
  await pass(1);
  links = createLinkClient({
    channel: () => ({ baseUrl: "https://cloud.example", fetch: linkRoute as unknown as typeof fetch }),
    syncOnce: () => phone.sync({ trigger: "link", downloadFiles: false }),
    sendPreviews: (source, signal) =>
      sendLinkPreviews({ node: phone, makePreviews: (photo) => makePreviewsOf(phone, photo) }, source, signal),
  });
});
afterEach(async () => {
  photos.close();
  vi.useRealTimers();
  await phone.close();
  folder.remove();
  vi.restoreAllMocks();
});

/** The cloud's route that makes a link: it refuses a photo that it does not know. */
async function linkRoute(_url: string, init: RequestInit): Promise<Response> {
  const { source, title } = JSON.parse(init.body as string) as { source: { recordId?: string }; title: string };
  if (source.recordId && !(await cloud.database.get(source.recordId as StarkeepId))) {
    return Response.json({ error: "No such record to share" }, { status: 404 });
  }
  heldAtLink.push(await filesInCloud());
  return Response.json({
    publicShare: { id: "s1", linkToken: "tok", source, title, createdAtMs: 1, expiresAtMs: null },
  });
}

/** The member takes photo `n`, and Photos takes it in. */
async function take(n: number): Promise<DataRecord> {
  roll.take(n);
  await importRoll(phone, roll);
  const { records } = await phone.databaseAdapter.query({ limit: 100 });
  return records.find((r) => r.contentHash === photoHash(n))!;
}

/** Each file that visitors can see: a preview as "photo@long edge", an original as "photo". */
async function filesInCloud(): Promise<string[]> {
  const { records } = await cloud.database.query({ limit: 100 });
  const names = new Map(records.filter((r) => !r.parentId).map((r) => [r.id, r.originalFilename!]));
  const held: string[] = [];
  for (const r of records) {
    if (!(await cloud.storage.has(r.objectStorageKey!))) continue;
    held.push(r.parentId ? `${names.get(r.parentId)}@${r.fidelity}` : names.get(r.id)!);
  }
  return held.sort();
}

const SMALL = [320, 640, 1280];
const previewsOf = (name: string) => SMALL.map((edge) => `${name}@${edge}`).sort();

/** Count the files that go up, by key. */
function uploads(): string[] {
  const keys: string[] = [];
  const putStream = cloud.storage.putStream.bind(cloud.storage);
  cloud.storage.putStream = async (...args) => {
    keys.push(args[0]);
    return putStream(...args);
  };
  return keys;
}

/** From now on, each file takes `ms` to go up. */
function eachFileTakes(ms: number): void {
  const putStream = cloud.storage.putStream.bind(cloud.storage);
  cloud.storage.putStream = async (...args) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    return putStream(...args);
  };
}

/** The cloud turns this many of the next requests away. Answers how many are left. */
function cloudTooBusy(left: { files: number; rows: number }): { files: number; rows: number } {
  const { sendNow } = phone.uploads!;
  vi.spyOn(phone.uploads!, "sendNow").mockImplementation(async (ids) => {
    if (left.files > 0) {
      left.files -= 1;
      throw new Error("presign batch of 3 failed: 429 Too Many Requests");
    }
    return sendNow(ids);
  });
  const { sync } = phone.engine!;
  vi.spyOn(phone.engine!, "sync").mockImplementation(async (options) => {
    if (left.rows > 0) {
      left.rows -= 1;
      throw new Error("/sync/exchange failed: 429 Too Many Requests");
    }
    return sync(options);
  });
  return left;
}

describe("a link made on mobile data", () => {
  it("has the photo's small previews in the cloud when its address appears, and not the original (PHOTOS-MOB-1086)", async () => {
    const photo = await take(1);
    const made = await links.createForPhoto(photo.id, "IMG_0001.jpg", "30d");
    expect(made.ok).toBe(true);
    expect(heldAtLink).toEqual([previewsOf("IMG_0001.jpg")]);

    await pass(60);
    expect(await filesInCloud()).toEqual(previewsOf("IMG_0001.jpg"));
  });

  it("sends nothing for a photo whose previews are in the cloud", async () => {
    const photo = await take(1);
    await links.createForPhoto(photo.id, "IMG_0001.jpg", "30d");
    const sent = uploads();
    const syncs = vi.spyOn(phone.engine!, "sync");
    await links.createForPhoto(photo.id, "IMG_0001.jpg", "30d");
    expect(heldAtLink).toHaveLength(2);
    expect(sent).toEqual([]);
    expect(syncs).not.toHaveBeenCalled();
  });

  it("sends no preview of a photo that the member keeps out of the cloud", async () => {
    const photo = await take(1);
    await makePreviewsOf(phone, photo);
    const { records } = await phone.databaseAdapter.query({ limit: 100 });
    await phone.databaseAdapter.upsertLabels(
      records.map((r) => ({
        recordId: r.id,
        appId: "starkeep",
        key: "no-cloud",
        value: "",
        recordType: r.type,
        hlc: r.updatedAt,
      })),
    );
    await links.createForPhoto(photo.id, "IMG_0001.jpg", "30d");
    expect((await cloud.storage.list("")).keys ?? []).toEqual([]);
  });

  it("asks a busy cloud again, for the files and for their rows", async () => {
    const photo = await take(1);
    const left = cloudTooBusy({ files: 1, rows: 1 });
    const made = links.createForPhoto(photo.id, "IMG_0001.jpg", "30d");
    await pass(5);
    expect((await made).ok).toBe(true);
    expect(left).toEqual({ files: 0, rows: 0 });
    expect(heldAtLink).toEqual([previewsOf("IMG_0001.jpg")]);
  });

  it("waits for the files although the cloud is too busy for their rows, and then sends the rows once more", async () => {
    const photo = await take(1);
    await pass(60);
    eachFileTakes(2_000);
    const left = cloudTooBusy({ files: 0, rows: 3 });
    const made = links.createForPhoto(photo.id, "IMG_0001.jpg", "30d");
    await pass(LINK_PREVIEW_MS / 1_000);
    expect((await made).ok).toBe(true);
    expect(left.rows).toBe(0);
    expect(heldAtLink).toEqual([previewsOf("IMG_0001.jpg")]);
  });

  it("sends only the newest photo's previews for an album (PHOTOS-MOB-1088)", async () => {
    const older = await take(1);
    await pass(1);
    const newest = await take(2);
    const album = await phone.albums.create("Beach");
    await phone.albums.add(album.id, [older.id, newest.id]);
    const made = await links.createForAlbum(album.id, "Beach", "30d");
    expect(made.ok).toBe(true);
    expect(heldAtLink).toEqual([previewsOf("IMG_0002.jpg")]);

    await pass(60);
    expect(await filesInCloud()).toEqual(previewsOf("IMG_0002.jpg"));
  });

  it("leaves the other files to the regular uploads, which send each file once on Wi-Fi", async () => {
    const sent = uploads();
    const photo = await take(1);
    await links.createForPhoto(photo.id, "IMG_0001.jpg", "30d");
    network = WIFI;
    void photos.onNetwork(WIFI);
    await pass(120);
    expect(await filesInCloud()).toEqual(["IMG_0001.jpg", ...previewsOf("IMG_0001.jpg")].sort());
    expect(new Set(sent).size).toBe(sent.length);
  });
});

describe("a link whose previews do not get through (PHOTOS-MOB-1087)", () => {
  it("appears once the previews fail", async () => {
    cloud.storage.putStream = async () => {
      throw new Error("the connection was reset");
    };
    const photo = await take(1);
    const made = await links.createForPhoto(photo.id, "IMG_0001.jpg", "30d");
    expect(made.ok).toBe(true);
    expect(heldAtLink).toEqual([[]]);
  });

  it("has the previews that arrived within the ten seconds, of a photo that the cloud knew before", async () => {
    const photo = await take(1);
    await pass(60);
    eachFileTakes(6_000);
    const made = links.createForPhoto(photo.id, "IMG_0001.jpg", "30d");
    await pass(LINK_PREVIEW_MS / 1_000 + 1);
    expect((await made).ok).toBe(true);
    expect(heldAtLink).toEqual([["IMG_0001.jpg@320"]]);
  });

  it("has the previews that arrived within the ten seconds, of a photo that the cloud knew before, from a cloud that was busy first", async () => {
    const photo = await take(1);
    await pass(60);
    eachFileTakes(6_000);
    cloudTooBusy({ files: 2, rows: 2 });
    const made = links.createForPhoto(photo.id, "IMG_0001.jpg", "30d");
    await pass(LINK_PREVIEW_MS / 1_000 + 1);
    expect((await made).ok).toBe(true);
    expect(heldAtLink).toEqual([["IMG_0001.jpg@320"]]);
  });

  it("appears after ten seconds while the previews still send, and they arrive afterwards", async () => {
    eachFileTakes(6_000);
    const photo = await take(1);
    let shownAfter: number | null = null;
    const start = Date.now();
    void links.createForPhoto(photo.id, "IMG_0001.jpg", "30d").then((made) => {
      if (made.ok) shownAfter = Date.now() - start;
    });
    await pass(LINK_PREVIEW_MS / 1_000 - 1);
    expect(shownAfter).toBeNull();
    await pass(2);
    expect(shownAfter).not.toBeNull();
    await pass(20);
    expect(await filesInCloud()).toEqual(previewsOf("IMG_0001.jpg"));
  });
});
