/**
 * An open Photos on a cloud that offers change notices. The real schedule, the
 * real notice connection and the real node run over a cloud in the same process
 * and a scripted network; a second node stands in for the member's computer.
 * `notices.test.ts` and `open-app-sync.test.ts` cover the rules one by one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCloudTokenSource, USER_TOKEN_HEADER, withUserToken } from "@starkeep/protocol-primitives";
import { cognitoFor, createSessionStore } from "../src/auth/session";
import { REAL_TIMERS } from "../src/deadline";
import type { MobileNode, SyncChannel } from "../src/node";
import type { NetworkSnapshot } from "../src/work/device-state";
import { createNoticeCloud, type NoticeCloud } from "../src/work/notices";
import type { ExchangeRequest, OpenAppSync } from "../src/work/open-app-sync";
import { fakeNoticeCloud, type FakeNoticeCloud } from "./helpers/fake-notice-cloud";
import { fakeSecureStore } from "./helpers/fake-secure-store";
import { openPhotos, pass, photosInGrid, WIFI } from "./helpers/open-photos";
import {
  cameraRoll,
  fakeCloud,
  importRoll,
  makePreviews,
  openPhone,
  phoneFolder,
  photoHash,
  type CameraRoll,
  type FakeCloud,
} from "./helpers/phone";

const DRIVE: SyncChannel = "starkeep-drive";
const PHOTOS: SyncChannel = "photos";

let folders: ReturnType<typeof phoneFolder>[];
let cloud: FakeCloud;
let notices: FakeNoticeCloud;
let phone: MobileNode;
let computer: MobileNode;
let computerRoll: CameraRoll;
let photos: OpenAppSync;
let network: NetworkSnapshot;
/** The exchanges of the open Photos, with the second each started in. */
let exchanges: { channel: SyncChannel; trigger: ExchangeRequest["trigger"]; at: number }[];
let start: number;

const second = () => Math.round((Date.now() - start) / 1_000);

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  folders = [phoneFolder(), phoneFolder()];
  cloud = fakeCloud();
  notices = fakeNoticeCloud();
  computerRoll = cameraRoll([]);
  computer = await openPhone({
    databasePath: folders[1]!.uri,
    roll: computerRoll,
    cloud: cloud.connect(),
    more: { nodeId: "computer" },
  });
  phone = await openSignedIn(notices.cloud);
  network = WIFI;
  exchanges = [];
  vi.useFakeTimers();
  start = Date.now();
});
afterEach(async () => {
  photos.close();
  vi.useRealTimers();
  await phone.close();
  await computer.close();
  folders.forEach((folder) => folder.remove());
  vi.restoreAllMocks();
});

const openSignedIn = (noticeCloud: NoticeCloud) =>
  openPhone({
    databasePath: folders[0]!.uri,
    roll: cameraRoll([]),
    cloud: { ...cloud.connect(), notices: noticeCloud },
  });

/** The member opens Photos and keeps it open. */
function keepOpen(): void {
  photos = openPhotos(phone, {
    network: () => network,
    notices,
    onExchange: (channel, { trigger }) => exchanges.push({ channel, trigger, at: second() }),
  });
  photos.enter();
}

/** Photos closes its node and opens it again without a cloud, as the app does after a sign-out. */
async function reopenSignedOut(): Promise<void> {
  photos.close();
  await phone.close();
  phone = await openPhone({ databasePath: folders[0]!.uri, roll: cameraRoll([]) });
}

/** The member adds photo `n` on the computer: its rows reach the cloud first, and its files a moment later. */
async function addOnComputer(n: number): Promise<void> {
  computerRoll.take(n);
  await importRoll(computer, computerRoll, "computer");
  await makePreviews(computer, "computer");
  await computer.syncDrive();
  notices.publish(DRIVE, "rows");
  await pass(1);
  await computer.uploads!.drain();
  notices.publish(DRIVE, "bytes");
}

/** Whether the phone's grid shows photo `n`. */
async function gridShows(n: number): Promise<boolean> {
  const { records } = await phone.databaseAdapter.query({ limit: 1000 });
  const record = records.find((r) => r.contentHash === photoHash(n));
  return record !== undefined && (await photosInGrid(phone)).includes(record.id);
}

describe("a sign-out", () => {
  it("leaves the phone's photos, and no later photo from the computer arrives (PHOTOS-MOB-089)", async () => {
    keepOpen();
    await pass(20);
    await addOnComputer(1);
    await pass(10);
    expect(await gridShows(1)).toBe(true);

    await photos.signOut(async () => pass(3));
    expect(notices.open()).toBe(0);
    await reopenSignedOut();
    const requests = cloud.state.requests;
    await addOnComputer(2);
    const ofComputer = cloud.state.requests - requests;
    await pass(30 * 60);
    expect(cloud.state.requests).toBe(requests + ofComputer);
    expect([await gridShows(1), await gridShows(2)]).toEqual([true, false]);
  });
});

describe("a member whom a cloud operator signed out of all devices", () => {
  /** The member's sign-in, at a user pool that a cloud operator can end it at. */
  async function signIn(onRejected: () => void) {
    const auth = { region: "us-east-2", userPoolId: "us-east-2_Pool1", mobileClientId: "client1", cognitoDomain: "x.example" };
    const pool = { ended: false, refreshes: 0 };
    const client = cognitoFor({ baseUrl: "https://d1.cloudfront.net", auth }, (async () => {
      pool.refreshes += 1;
      if (pool.ended) {
        return new Response(JSON.stringify({ __type: "NotAuthorizedException", message: "Refresh Token has been revoked" }), {
          status: 400,
        });
      }
      const exp = Math.floor(Date.now() / 1_000) + 15 * 60;
      const claims = Buffer.from(JSON.stringify({ sub: "user-1", exp, "cognito:groups": ["starkeep-users"] })).toString("base64url");
      return new Response(JSON.stringify({ AuthenticationResult: { IdToken: `h.${claims}.s`, AccessToken: "a", ExpiresIn: 900 } }));
    }) as typeof fetch);
    const store = createSessionStore(fakeSecureStore().store);
    await store.write({ refreshToken: "refresh-1", email: "sam@example.com" });
    const tokens = createCloudTokenSource({ client, store, onRejected });
    const channelUrl = "https://d1.cloudfront.net/apps/starkeep-drive";
    const cloudFetch = (async (url: string, init: RequestInit) => {
      expect(new Headers(init.headers).get(USER_TOKEN_HEADER)).toMatch(/^h\./);
      const body = url.endsWith("/push/ticket")
        ? await notices.cloud.requestTicket([DRIVE, PHOTOS])
        : { settings: null, push: await notices.cloud.readPushSettings() };
      return new Response(JSON.stringify(body));
    }) as typeof fetch;
    const noticeCloud = createNoticeCloud({
      channelUrl,
      fetch: withUserToken(cloudFetch, channelUrl, tokens),
      tokens,
      timers: REAL_TIMERS,
    });
    return { pool, noticeCloud };
  }

  it("sees no later caption on a phone left open, which asks for nothing more (PHOTOS-MOBSYNC-438)", async () => {
    let reopened: Promise<void> | null = null;
    const rejected = vi.fn(() => (reopened = reopenSignedOut()));
    const { pool, noticeCloud } = await signIn(rejected);
    await phone.close();
    phone = await openSignedIn(noticeCloud);

    keepOpen();
    await pass(20);
    await addOnComputer(1);
    await computer.syncPhotos();
    const { records } = await computer.databaseAdapter.query({ limit: 1000 });
    const photo = records.find((r) => r.contentHash === photoHash(1))!;
    await computer.captions.set(photo.id, "Old caption");
    await computer.syncPhotos();
    notices.publish(PHOTOS, "rows");
    await pass(5);
    expect(await phone.captions.get(photo.id)).toBe("Old caption");

    pool.ended = true;
    await pass(15 * 60);
    expect(rejected).toHaveBeenCalledTimes(1);
    await reopened;
    expect(notices.open()).toBe(0);

    await computer.captions.set(photo.id, "New caption");
    await computer.syncPhotos();
    notices.publish(PHOTOS, "rows");
    const before = [notices.asked.tickets.length, cloud.state.requests, pool.refreshes];
    await pass(60 * 60);
    expect([notices.asked.tickets.length, cloud.state.requests, pool.refreshes]).toEqual(before);
    expect(await phone.captions.get(photo.id)).toBe("Old caption");
  });
});
