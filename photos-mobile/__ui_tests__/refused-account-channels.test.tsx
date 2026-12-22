/**
 * The channels of a signed-in phone whose account the cloud refuses, as
 * `src/platform.ts` builds them (PHOTOS-MOB-456).
 *
 * The real `bringUpNode` runs, and the node it would open is replaced by one
 * that hands back its cloud. The network answers every request with the
 * refusal. The exchanges throw the cloud's sentence. The public links and the
 * change notices get the plain 403, because a throw reads to them as a phone
 * with no network.
 */
import type { SyncExchangeRequest } from "@starkeep/sync-engine";
import { AppNotAllowedError } from "../src/auth/app-refusal";
import type { MobileNodeOptions } from "../src/node";
import { bringUpNode, currentLinkChannel } from "../src/platform";

const SENTENCE = "This account cannot use Photos on this cloud.";
const CLOUD = "https://d111111abcdef8.cloudfront.net";

const mockItems = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => mockItems.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockItems.set(key, value),
  deleteItemAsync: async (key: string) => void mockItems.delete(key),
}));
jest.mock("../modules/starkeep-attested-key", () => ({
  __esModule: true,
  default: { signDigest: async () => "c2lnbmF0dXJl", generate: async () => [], remove: async () => undefined },
}));
jest.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digest: async () => new ArrayBuffer(32),
}));
jest.mock("@op-engineering/op-sqlite", () => ({ open: jest.fn() }));
jest.mock("expo-file-system", () => ({
  File: class {},
  Directory: class {},
  Paths: { document: { uri: "file:///docs/" }, cache: { uri: "file:///cache/" }, availableDiskSpace: null },
  UploadType: {},
}));
jest.mock("expo-file-system/legacy", () => ({ getFreeDiskStorageAsync: async () => 0 }));
jest.mock("expo-media-library", () => ({}));
jest.mock("../src/media/motion-photo-playback", () => ({ sweepMotionScratch: () => undefined }));
jest.mock("../src/node-identity", () => ({ loadNodeIdentity: async () => ({ nodeId: "phone" }) }));
jest.mock("../src/node", () => ({ createMobileNode: async (options: unknown) => options }));

const originalFetch = globalThis.fetch;
let asked: string[];

beforeEach(() => {
  asked = [];
  mockItems.clear();
  mockItems.set("starkeep.session.refreshToken", "refresh-1");
  mockItems.set("starkeep.session.keyId", "k".repeat(64));
  mockItems.set(
    "starkeep.session.cloud",
    JSON.stringify({
      baseUrl: CLOUD,
      auth: {
        region: "us-east-1",
        userPoolId: "us-east-1_pool",
        mobileClientId: "mobile1",
        cognitoDomain: "login.auth.us-east-1.amazoncognito.com",
      },
    }),
  );
  const claims = Buffer.from(JSON.stringify({ sub: "user-1", exp: Date.now() / 1000 + 3600 })).toString("base64url");
  globalThis.fetch = (async (input: string) => {
    if (input.startsWith("https://cognito-idp.")) {
      const tokens = { IdToken: `h.${claims}.s`, AccessToken: `h.${claims}.s`, ExpiresIn: 3600 };
      return new Response(JSON.stringify({ AuthenticationResult: tokens }));
    }
    asked.push(input);
    return new Response(JSON.stringify({ error: SENTENCE, code: "APP_NOT_ALLOWED" }), { status: 403 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

it("throws the sentence from both sync channels, and hands the links and the notices the plain 403 (PHOTOS-MOB-456)", async () => {
  const { cloud } = (await bringUpNode()).node as unknown as { cloud: NonNullable<MobileNodeOptions["cloud"]> };
  const refused = new AppNotAllowedError(SENTENCE);
  await expect(cloud.transport.exchange({} as SyncExchangeRequest)).rejects.toEqual(refused);
  await expect(cloud.photos!.transport.exchange({} as SyncExchangeRequest)).rejects.toEqual(refused);
  expect(asked).toEqual([
    `${CLOUD}/apps/starkeep-drive/sync/exchange`,
    `${CLOUD}/apps/photos/sync/exchange`,
  ]);

  const links = await currentLinkChannel()!.fetch(`${CLOUD}/apps/photos/data/public-shares`);
  expect(links.status).toBe(403);
  expect(await cloud.notices!.requestTicket(["photos"])).toBeNull();
});
