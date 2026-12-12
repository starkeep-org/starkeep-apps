/**
 * What an update of Photos does to the phone's library (STA-295).
 *
 * Each test starts from a database file that an earlier Photos left
 * (`__tests__/fixtures/`) and opens it through `createMobileNode`, as
 * `bringUpNode` does on the first launch after the update.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MobileNode } from "../src/node";
import {
  cameraRoll,
  fakeCloud,
  FIXTURE_PHOTOS,
  importRoll,
  layDownLibrary,
  openPhone,
  phoneFolder,
  photoHashes,
  photosOnComputer,
  seedFixtureCloud,
  shownPhotos,
  type CameraRoll,
  type FakeCloud,
} from "./helpers/phone";

let folder: ReturnType<typeof phoneFolder>;
let roll: CameraRoll;
let cloud: FakeCloud;
const open = new Set<MobileNode>();

async function launch(more: Partial<Parameters<typeof openPhone>[0]> = {}): Promise<MobileNode> {
  const node = await openPhone({ databasePath: folder.uri, roll, cloud: cloud.connect(), ...more });
  open.add(node);
  return node;
}
async function quit(node: MobileNode): Promise<void> {
  open.delete(node);
  await node.close();
}

beforeEach(() => {
  folder = phoneFolder();
  roll = cameraRoll(FIXTURE_PHOTOS.all);
  cloud = fakeCloud();
});
afterEach(async () => {
  for (const node of [...open]) await quit(node);
  folder.remove();
});

describe("the update that records upgrades", () => {
  it("keeps every photo, and sends the ones not yet synced (PHOTOS-MOBSYNC-050)", async () => {
    layDownLibrary(folder.path, "library-storage-sqlite-0.10.2");
    const phone = await launch();

    expect(await shownPhotos(phone)).toEqual(photoHashes(FIXTURE_PHOTOS.all));
    const albums = await phone.albums.list();
    expect(albums.map((album) => [album.title, album.memberCount])).toEqual([["Autumn", 2]]);

    await seedFixtureCloud(cloud, phone);
    await phone.sync();
    await phone.uploads!.drain();
    const onComputer = await photosOnComputer(cloud);
    expect(onComputer).toEqual(photoHashes(FIXTURE_PHOTOS.all));
  });

  it("opens the oldest layout in use, and takes in and sends photos with it", async () => {
    layDownLibrary(folder.path, "empty-storage-sqlite-0.5.0");
    const phone = await launch();
    phone.importWithoutPull();
    await importRoll(phone, roll);
    await phone.sync();
    await phone.uploads!.drain();
    expect(await shownPhotos(phone)).toEqual(photoHashes(FIXTURE_PHOTOS.all));
    expect(await cloud.holds(1)).toBe(true);
  });
});
