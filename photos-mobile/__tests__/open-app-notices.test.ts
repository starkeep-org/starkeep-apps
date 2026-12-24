/**
 * An open Photos on a cloud that offers change notices. The real schedule, the
 * real notice connection and the real node run over a cloud in the same process
 * and a scripted network; a second node stands in for the member's computer.
 * `notices.test.ts` and `open-app-sync.test.ts` cover the rules one by one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { USER_TOKEN_HEADER, withUserToken } from "@starkeep/protocol-primitives";
import { createPhoneTokens, createSessionStore } from "../src/auth/session";
import { REAL_TIMERS } from "../src/deadline";
import type { MobileNode, SyncChannel } from "../src/node";
import type { NetworkSnapshot } from "../src/work/device-state";
import { runWorkTick } from "../src/work/tick";
import { CloudUnansweredError } from "../src/work/version-gate";
import { createNoticeCloud, type NoticeCloud } from "../src/work/notices";
import type { ExchangeRequest, OpenAppSync } from "../src/work/open-app-sync";
import { fakeNoticeCloud, type FakeNoticeCloud } from "./helpers/fake-notice-cloud";
import type { cloudHealth } from "./helpers/cloud-health";
import { fakeSecureStore } from "./helpers/fake-secure-store";
import { MOBILE_DATA, NO_NETWORK, openPhotos, pass, photosInGrid, WIFI } from "./helpers/open-photos";
import {
  cameraRoll,
  fakeCloud,
  importRoll,
  makePreviews,
  openPhone,
  phoneFolder,
  photoHash,
  photoHashes,
  photosOnComputer,
  type CameraRoll,
  type FakeCloud,
} from "./helpers/phone";

// A test that times out goes on, and its loop then moves the clock of the tests
// after it. An hour on a busy machine takes longer than Vitest's five seconds.
vi.setConfig({ testTimeout: 60_000 });

const DRIVE: SyncChannel = "starkeep-drive";
const PHOTOS: SyncChannel = "photos";

let folders: ReturnType<typeof phoneFolder>[];
let cloud: FakeCloud;
let notices: FakeNoticeCloud;
let phone: MobileNode;
let phoneRoll: CameraRoll;
let computer: MobileNode;
let computerRoll: CameraRoll;
let photos: OpenAppSync;
let network: NetworkSnapshot;
/** The exchanges of the open Photos, with the second each started in. */
let exchanges: { channel: SyncChannel; trigger: ExchangeRequest["trigger"]; at: number }[];
let start: number;
/** Why the phone's requests fail now, or null. The computer's go through. */
let phoneTrouble: string | null;
/** How long each request of the phone takes. */
let phoneRequestMs: number;
/** How many of the phone's next requests get no answer at all. */
let phoneUnanswered: number;
/** How often the phone asked for the cloud's sync version. */
let versionsAsked: () => number;

const second = () => Math.round((Date.now() - start) / 1_000);

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  folders = [phoneFolder(), phoneFolder()];
  cloud = fakeCloud();
  notices = fakeNoticeCloud();
  phoneTrouble = null;
  phoneRequestMs = 0;
  phoneUnanswered = 0;
  phoneRoll = cameraRoll([]);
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

/** `target`, reached over the phone's network and refused as {@link phoneTrouble} says. */
const overPhoneNetwork = <T extends object>(target: T): T =>
  new Proxy(target, {
    get(object, key) {
      const value: unknown = Reflect.get(object, key, object);
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        if (phoneUnanswered > 0) {
          phoneUnanswered -= 1;
          await new Promise(() => undefined);
        }
        if (phoneRequestMs > 0) await new Promise((resolve) => setTimeout(resolve, phoneRequestMs));
        if (phoneTrouble !== null) throw new Error(phoneTrouble);
        return (value as (...a: unknown[]) => unknown).apply(object, args);
      };
    },
  });

function openSignedIn(noticeCloud: NoticeCloud): Promise<MobileNode> {
  const { transport, remoteObjectStorage, photos: own, health, ...rest } = cloud.connect();
  versionsAsked = (health as ReturnType<typeof cloudHealth>).asked;
  return openPhone({
    databasePath: folders[0]!.uri,
    roll: phoneRoll,
    cloud: {
      ...rest,
      health,
      transport: overPhoneNetwork(transport),
      remoteObjectStorage: overPhoneNetwork(remoteObjectStorage),
      photos: {
        transport: overPhoneNetwork(own!.transport),
        remoteObjectStorage: overPhoneNetwork(own!.remoteObjectStorage),
      },
      notices: noticeCloud,
    },
  });
}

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
  phone = await openPhone({ databasePath: folders[0]!.uri, roll: phoneRoll });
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

/** The phone's network, and what it reaches there. Android reports the change or stays silent. */
function move(to: NetworkSnapshot, android: "reports it" | "stays silent" = "reports it"): void {
  network = to;
  const online = to !== NO_NETWORK;
  // A connection belongs to the network it opened on.
  notices.cut();
  notices.state.endpoint = online ? "open" : "blocked";
  notices.state.busy = !online;
  phoneTrouble = online ? null : "Network request failed";
  if (android === "reports it") void photos.onNetwork(to);
}

/** The member takes photo `n` with the phone, and Photos takes it in. */
async function takeWithPhone(n: number): Promise<void> {
  phoneRoll.take(n);
  await importRoll(phone, phoneRoll);
  void photos.request("media-change");
}

const triggers = () => new Set(exchanges.map(({ trigger }) => trigger));

describe("a photo from the computer, with Photos open and listening", () => {
  // The registration for phones alone differs only in the cloud, whose own
  // suite issues the ticket without cloud Photos (ACCESS-412 in starkeep-core).
  async function showsWithinTenSeconds(on: NetworkSnapshot): Promise<void> {
    network = on;
    keepOpen();
    // Between two ticks of the timer, which would otherwise bring the photo.
    await pass(65);
    exchanges = [];
    await addOnComputer(1);
    await pass(10);
    expect(await gridShows(1)).toBe(true);
    expect(triggers()).toEqual(new Set(["notice"]));
  }

  it("shows within ten seconds on Wi-Fi (PHOTOS-MOBSYNC-433)", () => showsWithinTenSeconds(WIFI));
  it("shows within ten seconds on mobile data (PHOTOS-MOBSYNC-433)", () => showsWithinTenSeconds(MOBILE_DATA));
});

describe("an idle Photos that listens", () => {
  it("asks only at each renewal of its connection, once per channel, for an hour (PHOTOS-MOBSYNC-434)", async () => {
    keepOpen();
    await pass(20);
    await addOnComputer(1);
    await pass(3 * 60);
    expect(phone.uploads!.stats().state).toBe("running");

    exchanges = [];
    const requests = () => cloud.state.requests + versionsAsked();
    const renewals = notices.asked.tickets.length;
    const askedAt: number[] = [];
    for (let s = 0; s < 60 * 60; s += 1) {
      const before = requests();
      await pass(1);
      if (requests() > before) askedAt.push(Date.now());
    }
    const tickets = notices.asked.tickets.slice(renewals);
    // A quarter of an hour, less the one to three minutes a renewal leads by.
    expect(tickets.length).toBeGreaterThanOrEqual(4);
    expect(tickets.length).toBeLessThanOrEqual(5);
    for (const channel of [DRIVE, PHOTOS]) {
      expect(exchanges.filter((e) => e.channel === channel).map((e) => e.trigger)).toEqual(
        tickets.map(() => "catch-up"),
      );
    }
    // No other request either: the version route and the files included.
    for (const at of askedAt) expect(tickets.some((t) => at >= t && at - t <= 10_000)).toBe(true);
  });
});

describe("an open Photos that lost its connection", () => {
  /** Whether Android reports a change of the network, or only a look at the network finds it. */
  type Android = "reports it" | "stays silent";

  async function comesBackOnline(android: Android): Promise<void> {
    keepOpen();
    await pass(20);
    move(NO_NETWORK, android);
    await pass(60);
    await addOnComputer(1);
    await pass(4 * 60);
    expect(await gridShows(1)).toBe(false);

    move(WIFI, android);
    await pass(60);
    expect(await gridShows(1)).toBe(true);
    // And it listens again.
    exchanges = [];
    await addOnComputer(2);
    await pass(10);
    expect(await gridShows(2)).toBe(true);
    expect(triggers()).toEqual(new Set(["notice"]));
  }

  async function movesToMobileData(android: Android): Promise<void> {
    keepOpen();
    await pass(20);
    move(MOBILE_DATA, android);
    await addOnComputer(1);
    await pass(60);
    expect(await gridShows(1)).toBe(true);
    expect(notices.open()).toBe(1);
  }

  it("shows a photo from meanwhile within a minute after five minutes offline (PHOTOS-MOBSYNC-436)", () =>
    comesBackOnline("reports it"));
  it("does so too when Android reports neither the loss nor the return", () => comesBackOnline("stays silent"));
  it("shows a photo from meanwhile within a minute after a move to mobile data (PHOTOS-MOBSYNC-436)", () =>
    movesToMobileData("reports it"));
  it("does so too when Android does not report the move", () => movesToMobileData("stays silent"));
});

describe("a deployment that turns the phone away for a minute", () => {
  it("still brings the photo of that minute, within a minute of answering again (PHOTOS-MOBSYNC-437)", async () => {
    keepOpen();
    await pass(65);
    phoneTrouble = "failed: 503 Service Unavailable";
    await addOnComputer(1);
    await pass(60);
    expect(await gridShows(1)).toBe(false);
    // The connection held all along.
    expect([notices.open(), notices.accepted()]).toEqual([1, 1]);

    phoneTrouble = null;
    await pass(60);
    expect(await gridShows(1)).toBe(true);
    // The timer goes again once each channel has succeeded.
    exchanges = [];
    await pass(5 * 60);
    expect(exchanges).toEqual([]);
  });

  it("brings a photo whose notice came while an exchange was failing", async () => {
    keepOpen();
    await pass(65);
    exchanges = [];
    phoneRequestMs = 5_000;
    phoneTrouble = "failed: 503 Service Unavailable";
    notices.publish(DRIVE, "rows");
    await pass(2);
    await addOnComputer(1);
    phoneRequestMs = 0;
    phoneTrouble = null;
    await pass(10);
    expect(await gridShows(1)).toBe(true);
    expect(triggers()).toEqual(new Set(["notice"]));
  });
});

describe("an exchange whose answer never arrives", () => {
  /** One exchange on Drive's channel waits for an answer that got lost. */
  async function losesAnAnswer(): Promise<void> {
    keepOpen();
    await pass(65);
    phoneUnanswered = 1;
    notices.publish(DRIVE, "rows");
    await pass(5);
    expect(phoneUnanswered).toBe(0);
    await addOnComputer(1);
    await pass(10);
  }

  it("holds the photos after it back for a few minutes, and not until a restart", async () => {
    await losesAnAnswer();
    await pass(6 * 60);
    expect(await gridShows(1)).toBe(true);
    // The timer goes again once the channel has succeeded.
    exchanges = [];
    await pass(5 * 60);
    expect(triggers()).not.toContain("timer");
  });

  it("ends with the message for a cloud out of reach", async () => {
    keepOpen();
    await pass(65);
    phoneUnanswered = 1;
    const ended = expect(phone.syncDrive({ trigger: "button" })).rejects.toThrow(new CloudUnansweredError());
    await pass(6 * 60);
    await ended;
  });

  it("holds nothing back once the member has been away for an hour", async () => {
    await losesAnAnswer();
    photos.leave();
    await pass(60 * 60);
    photos.enter();
    await pass(10);
    expect(await gridShows(1)).toBe(true);
  });
});

describe("a network change during an exchange", () => {
  it("leads to an exchange on the new network once the old one ends", async () => {
    keepOpen();
    await pass(65);
    phoneRequestMs = 5_000;
    notices.publish(DRIVE, "rows");
    await pass(2);
    exchanges = [];
    move(MOBILE_DATA);
    // The request under way dies with its network.
    phoneTrouble = "Software caused connection abort";
    await pass(4);
    phoneTrouble = null;
    phoneRequestMs = 0;
    await addOnComputer(1);
    await pass(20);
    expect(exchanges[0]).toMatchObject({ channel: DRIVE, trigger: "network" });
    expect(await gridShows(1)).toBe(true);
    expect(notices.open()).toBe(1);
  });
});

describe("a cloud from before change notices", () => {
  beforeEach(() => {
    notices.state.offers = false;
  });

  async function showsWithinAMinute(on: NetworkSnapshot): Promise<void> {
    network = on;
    keepOpen();
    await pass(65);
    await addOnComputer(1);
    await pass(60);
    expect(await gridShows(1)).toBe(true);
    expect(notices.asked.tickets).toEqual([]);
  }

  it("shows a photo from the computer within a minute on mobile data (PHOTOS-MOBSYNC-028)", () =>
    showsWithinAMinute(MOBILE_DATA));
  it("shows a photo from the computer within a minute on Wi-Fi (PHOTOS-MOBSYNC-034)", () => showsWithinAMinute(WIFI));

  it("gives an open Photos notices within fifteen minutes of its update (PHOTOS-MOBSYNC-439)", async () => {
    keepOpen();
    await pass(65);
    notices.state.offers = true;
    await pass(15 * 60);
    exchanges = [];
    await addOnComputer(1);
    await pass(10);
    expect(await gridShows(1)).toBe(true);
    expect(triggers()).toEqual(new Set(["notice"]));
  });
});

describe("a phone that gets no notices any more", () => {
  it("shows a photo within a minute on a Wi-Fi that blocks the notice address (PHOTOS-MOBSYNC-034)", async () => {
    notices.state.endpoint = "blocked";
    keepOpen();
    await pass(65);
    await addOnComputer(1);
    await pass(60);
    expect(await gridShows(1)).toBe(true);
    expect(notices.accepted()).toBe(0);
  });

  it("shows a photo within a minute once the cloud no longer offers them", async () => {
    keepOpen();
    await pass(65);
    notices.state.offers = false;
    // The next renewal finds no offer, and the connection ends.
    await pass(15 * 60);
    expect(notices.open()).toBe(0);
    await addOnComputer(1);
    await pass(60);
    expect(await gridShows(1)).toBe(true);
  });
});

describe("a listening phone whose own photo has to wait", () => {
  it("sends it once the cloud runs the phone's sync version (PHOTOS-MOBSYNC-055)", async () => {
    const { version } = cloud.state.health;
    cloud.state.health.version = version - 1;
    keepOpen();
    await pass(65);
    expect(notices.open()).toBe(1);
    await takeWithPhone(1);
    await pass(5 * 60);
    expect(await cloud.holds(1)).toBe(false);

    cloud.state.health.version = version;
    // The banner goes within two minutes, and the photo leaves with it.
    await pass(2 * 60 + 30);
    expect(await photosOnComputer(cloud)).toEqual(photoHashes([1]));
  });

  it("sends it once the cloud's upgrade ends (PHOTOS-MOBSYNC-056)", async () => {
    keepOpen();
    await pass(65);
    cloud.state.upgrading = true;
    await takeWithPhone(1);
    await pass(5 * 60);
    expect(await cloud.holds(1)).toBe(false);

    cloud.state.upgrading = false;
    // The upload that failed for five minutes goes again within ten.
    await pass(10 * 60);
    expect(await photosOnComputer(cloud)).toEqual(photoHashes([1]));
  });
});

describe("a phone whose Photos was closed overnight", () => {
  it("shows the computer's photo the next morning with no network (PHOTOS-MOBSYNC-432)", async () => {
    keepOpen();
    await pass(20);
    photos.leave();
    await addOnComputer(1);
    const window = runWorkTick(
      {
        node: phone,
        device: { hasNetwork: true, isUnmetered: true, isCharging: true, isStorageLow: false, batteryLevel: 1 },
        importRecent: async () => ({ imported: 0, skipped: 0, failed: 0 }),
      },
      { deadlineMs: Date.now() + 90_000 },
    );
    await pass(90);
    await window;

    move(NO_NETWORK);
    photos.enter();
    await pass(1);
    expect(await gridShows(1)).toBe(true);
  });
});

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

/** The member's sign-in, at a user pool that a cloud operator can end it at. */
async function signIn(onRejected: () => void) {
  const auth = { region: "us-east-2", userPoolId: "us-east-2_Pool1", mobileClientId: "client1", cognitoDomain: "x.example" };
  const pool = { ended: false, silent: false, refreshes: 0 };
  const poolFetch = (async () => {
    pool.refreshes += 1;
    if (pool.silent) return new Promise(() => undefined);
    if (pool.ended) {
      return new Response(JSON.stringify({ __type: "NotAuthorizedException", message: "Refresh Token has been revoked" }), {
        status: 400,
      });
    }
    const exp = Math.floor(Date.now() / 1_000) + 15 * 60;
    const claims = Buffer.from(JSON.stringify({ sub: "user-1", exp, "cognito:groups": ["starkeep-users"] })).toString("base64url");
    return new Response(JSON.stringify({ AuthenticationResult: { IdToken: `h.${claims}.s`, AccessToken: "a", ExpiresIn: 900 } }));
  }) as typeof fetch;
  const { store } = fakeSecureStore();
  await createSessionStore(store).write({ refreshToken: "refresh-1", email: "sam@example.com" });
  const tokens = createPhoneTokens({
    cloud: { baseUrl: "https://d1.cloudfront.net", auth },
    store,
    timers: REAL_TIMERS,
    onRejected,
    fetch: poolFetch,
  });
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

describe("a sign-in after a sign-out", () => {
  it("brings photos at once, although an exchange of the old sign-in still waits for its answer", async () => {
    keepOpen();
    await pass(65);
    phoneUnanswered = 1;
    notices.publish(DRIVE, "rows");
    await pass(5);
    expect(phoneUnanswered).toBe(0);
    await photos.signOut(async () => pass(1));
    await reopenSignedOut();
    await pass(1);
    await phone.close();
    phone = await openSignedIn(notices.cloud);
    keepOpen();
    await pass(20);
    await addOnComputer(1);
    await pass(10);
    expect(await gridShows(1)).toBe(true);

    // The limit on the old answer passes, and the new sign-in stays settled.
    exchanges = [];
    await pass(6 * 60);
    expect(triggers()).not.toContain("timer");
    expect(notices.open()).toBe(1);
  });
});

describe("a member whom a cloud operator signed out of all devices", () => {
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

describe("a token refresh whose answer never arrives", () => {
  it("holds the notice connection back for a few minutes, and not until a restart", async () => {
    const { pool, noticeCloud } = await signIn(() => undefined);
    await phone.close();
    phone = await openSignedIn(noticeCloud);
    pool.silent = true;
    keepOpen();
    await pass(65);
    expect(pool.refreshes).toBe(1);
    pool.silent = false;
    await pass(10 * 60);
    expect(notices.open()).toBe(1);
  });
});
