/**
 * A member who signs out and signs in at another address of the same cloud,
 * such as its custom domain in place of its cloudfront.net address. The real
 * sign-in, the real session store and the real node run over one cloud. Only
 * the sign-in uses the address here: the node syncs with an in-process peer.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHLCClock } from "@starkeep/protocol-primitives";
import { loadSignedIn, signInPhone, signOutPhone, type PhoneSignInDeps } from "../src/auth/session";
import type { MobileNode } from "../src/node";
import { deleteLibraryRecord } from "../src/photos/delete-record";
import { fakeSecureStore } from "./helpers/fake-secure-store";
import {
  cameraRoll,
  fakeCloud,
  importRoll,
  openPhone,
  PHONE_NODE_ID,
  PHONE_USER,
  phoneFolder,
  photoHash,
  photoHashes,
  photosOnComputer,
  shownPhotos,
  type CameraRoll,
  type FakeCloud,
} from "./helpers/phone";

const CLOUDFRONT = "https://d1.cloudfront.net";
const CUSTOM = "https://photos.example.com";
const POOL = {
  region: "us-east-2",
  userPoolId: "us-east-2_Pool1",
  mobileClientId: "mobileclient1",
  cognitoDomain: "starkeep-1.auth.us-east-2.amazoncognito.com",
};

/** The sign-in side of the cloud, which answers alike at both addresses, and the member's browser. */
function signInSide() {
  const revoked: string[] = [];
  let issued = 0;
  const json = (body: unknown) => new Response(JSON.stringify(body));
  const answer = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input);
    for (const address of [CLOUDFRONT, CUSTOM]) {
      if (url === `${address}/auth/config`) return json({ ...POOL, deviceClientId: "deviceclient1" });
      if (url === `${address}/apps/starkeep-drive/mobile/keys`) return json({ keyId: "k".repeat(64), appId: "photos" });
    }
    if (url.startsWith(`https://${POOL.cognitoDomain}/oauth2/authorize?`)) return new Response("Sign in");
    if (url === `https://${POOL.cognitoDomain}/oauth2/token`) {
      issued += 1;
      const claims = { sub: PHONE_USER, email: "sam@example.com", exp: 2_000_000_000, "cognito:groups": ["starkeep-users"] };
      return json({
        id_token: `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`,
        access_token: "access",
        refresh_token: `refresh-${issued}`,
        expires_in: 900,
      });
    }
    if (url === "https://cognito-idp.us-east-2.amazonaws.com/") {
      revoked.push((JSON.parse(String(init?.body)) as { Token: string }).Token);
      return json({});
    }
    throw new Error(`no answer for ${url}`);
  }) as typeof fetch;
  const deps: PhoneSignInDeps = {
    openAuthSession: async (url, callback) => ({
      type: "success",
      url: `${callback}?code=code&state=${new URLSearchParams(url.slice(url.indexOf("?") + 1)).get("state")}`,
    }),
    randomBytes: (n) => new Uint8Array(randomBytes(n)),
    sha256: async (bytes) => new Uint8Array(createHash("sha256").update(bytes).digest()),
    attestedKey: {
      generate: async () => ["bGVhZg=="],
      signDigest: async () => "c2ln",
      remove: async () => undefined,
    },
    fetch: answer,
  };
  return { deps, revoked };
}

let folder: ReturnType<typeof phoneFolder>;
let roll: CameraRoll;
let cloud: FakeCloud;
let signIns: ReturnType<typeof signInSide>;
let store: ReturnType<typeof fakeSecureStore>["store"];
let phone: MobileNode;

/** Photos opens its node again as the app does: with a cloud only while a sign-in is kept. */
async function reopen(): Promise<void> {
  await phone?.close();
  const signedIn = await loadSignedIn(store);
  phone = await openPhone({ databasePath: folder.uri, roll, ...(signedIn ? { cloud: cloud.connect() } : {}) });
}

async function signInAt(baseUrl: string): Promise<void> {
  await signInPhone(store, { baseUrl, libraryOwner: phone.libraryOwner() }, signIns.deps);
  await reopen();
  expect((await loadSignedIn(store))?.cloud.baseUrl).toBe(baseUrl);
}

async function signOut(): Promise<void> {
  await signOutPhone(store, signIns.deps.attestedKey, signIns.deps.fetch);
  await reopen();
  expect(phone.engine).toBeNull();
}

async function takeIn(n: number): Promise<void> {
  roll.take(n);
  await importRoll(phone, roll);
}

async function recordOf(node: MobileNode, n: number) {
  const { records } = await node.databaseAdapter.query({ limit: 1000 });
  return records.find((r) => r.contentHash === photoHash(n))!;
}

async function syncAll(): Promise<void> {
  await phone.sync({ trigger: "button" });
  await phone.uploads!.drain();
}

/** What another signed-in device of the member shows of captions and albums after its sync. */
async function onAnotherDevice() {
  const other = phoneFolder();
  const node = await openPhone({
    databasePath: other.uri,
    roll: cameraRoll([]),
    cloud: cloud.connect(),
    more: { nodeId: "computer" },
  });
  try {
    await node.sync();
    const albums = await node.albums.list();
    return {
      captions: await Promise.all([1, 3].map(async (n) => node.captions.get((await recordOf(node, n)).id))),
      albums: await Promise.all(
        albums.map(async (a) => [a.title, (await node.albums.members(a.id)).map((r) => r.contentHash).sort()]),
      ),
    };
  } finally {
    await node.close();
    other.remove();
  }
}

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  folder = phoneFolder();
  roll = cameraRoll([]);
  cloud = fakeCloud();
  signIns = signInSide();
  ({ store } = fakeSecureStore());
  phone = await openPhone({ databasePath: folder.uri, roll });
});
afterEach(async () => {
  await phone.close();
  folder.remove();
  vi.restoreAllMocks();
});

describe("signing out, and in again at another address of the same cloud", () => {
  it.each([
    ["the cloudfront.net address to the custom domain", CLOUDFRONT, CUSTOM],
    ["the custom domain to the cloudfront.net address", CUSTOM, CLOUDFRONT],
  ])("keeps every photo and every waiting change, from %s (PHOTOS-MOB-1073)", async (_name, first, second) => {
    await signInAt(first);
    await takeIn(1);
    await takeIn(2);
    await takeIn(4);
    await syncAll();
    await phone.captions.set((await recordOf(phone, 1)).id, "Old caption");
    await syncAll();
    expect(await photosOnComputer(cloud)).toEqual(photoHashes([1, 2, 4]));

    // The cloud is out of reach, so each of these changes waits on the phone.
    cloud.state.upgrading = true;
    await takeIn(3);
    await phone.captions.set((await recordOf(phone, 1)).id, "New caption");
    await phone.captions.set((await recordOf(phone, 3)).id, "Of a new photo");
    const album = await phone.albums.create("Beach");
    await phone.albums.add(album.id, [(await recordOf(phone, 1)).id, (await recordOf(phone, 3)).id]);
    await deleteLibraryRecord(
      {
        database: phone.databaseAdapter,
        clock: createHLCClock({ nodeId: PHONE_NODE_ID }),
        aliases: phone.mediaAliases,
        assetExists: () => false,
        onDelete: phone.sendChanges,
      },
      (await recordOf(phone, 4)).id,
    );
    await expect(syncAll()).rejects.toThrow();
    expect(await cloud.holds(3)).toBe(false);

    await signOut();
    expect(await shownPhotos(phone)).toEqual(photoHashes([1, 2, 3]));
    // One more photo, taken in while nobody is signed in.
    await takeIn(5);

    await signInAt(second);
    cloud.state.upgrading = false;
    expect(await shownPhotos(phone)).toEqual(photoHashes([1, 2, 3, 5]));
    await syncAll();

    expect(await shownPhotos(phone)).toEqual(photoHashes([1, 2, 3, 5]));
    expect(await phone.captions.get((await recordOf(phone, 1)).id)).toBe("New caption");
    expect((await phone.albums.list()).map((a) => a.title)).toEqual(["Beach"]);
    expect((await phone.albums.members(album.id)).map((r) => r.contentHash).sort()).toEqual(photoHashes([1, 3]));
    expect(await photosOnComputer(cloud)).toEqual(photoHashes([1, 2, 3, 5]));
    const other = await onAnotherDevice();
    expect(other.captions).toEqual(["New caption", "Of a new photo"]);
    expect(other.albums).toEqual([["Beach", photoHashes([1, 3])]]);
    expect(signIns.revoked).toEqual(["refresh-1"]);
  });

  it("sends a photo's file whose record alone had reached the cloud (PHOTOS-MOB-1073)", async () => {
    await signInAt(CLOUDFRONT);
    await takeIn(1);
    await phone.syncDrive({ trigger: "button", downloadFiles: false });
    expect((await cloud.database.query({ limit: 10 })).records.map((r) => r.contentHash)).toEqual([photoHash(1)]);
    expect(await cloud.holds(1)).toBe(false);

    await signOut();
    await signInAt(CUSTOM);
    await syncAll();
    expect(await cloud.holds(1)).toBe(true);
    expect(await shownPhotos(phone)).toEqual(photoHashes([1]));
  });
});
