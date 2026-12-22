/**
 * A cloud that refuses this phone's syncs, because a cloud operator limited
 * the account to other apps. The node, its database and the sync transport are
 * real, and a scripted `fetch` stands in for the cloud.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHttpSyncTransport } from "@starkeep/sync-engine";
import { AppNotAllowedError, throwingAppRefusal } from "../src/auth/app-refusal";
import type { MobileNode } from "../src/node";
import { cameraRoll, fakeCloud, importRoll, openPhone, phoneFolder, photoHashes, shownPhotos } from "./helpers/phone";

const SENTENCE = "This account cannot use Photos on this cloud.";
const CHANNEL = "https://d1.cloudfront.net/apps/starkeep-drive";
const REFUSAL = JSON.stringify({ error: SENTENCE, code: "APP_NOT_ALLOWED" });

const answering = (body: string, status: number) =>
  throwingAppRefusal((async () => new Response(body, { status })) as typeof fetch);

describe("a sync that the cloud refuses for the account", () => {
  let folder: ReturnType<typeof phoneFolder>;
  let phone: MobileNode | null = null;

  beforeEach(() => {
    folder = phoneFolder();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(async () => {
    await phone?.close();
    phone = null;
    folder.remove();
    vi.restoreAllMocks();
  });

  /** A phone with photos 1 and 2, whose Drive channel goes over `cloudFetch`. */
  async function phoneOver(cloudFetch: typeof fetch): Promise<MobileNode> {
    const roll = cameraRoll([1, 2]);
    phone = await openPhone({
      databasePath: folder.uri,
      roll,
      cloud: { ...fakeCloud().connect(), transport: createHttpSyncTransport({ baseUrl: CHANNEL, fetch: cloudFetch }) },
    });
    await importRoll(phone, roll);
    return phone;
  }

  it("ends with the cloud's own sentence and leaves the phone's photos in the library (PHOTOS-MOB-456)", async () => {
    const node = await phoneOver(answering(REFUSAL, 403));
    const err = await node.syncDrive({ trigger: "button" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppNotAllowedError);
    expect((err as Error).message).toBe(SENTENCE);
    expect(await shownPhotos(node)).toEqual(photoHashes([1, 2]));
  });

  it("ends an ordinary 403 with the transport's error, as before", async () => {
    const node = await phoneOver(answering('{"error":"Type not granted"}', 403));
    await expect(node.syncDrive({ trigger: "button" })).rejects.toThrow(
      /^\/sync\/exchange failed: 403 .*Type not granted/,
    );
  });
});

describe("throwingAppRefusal", () => {
  it("hands back every other answer unread", async () => {
    for (const [body, status] of [
      ['{"message":"Forbidden"}', 403],
      ["<html>Forbidden</html>", 403],
      ['{"code":"APP_NOT_ALLOWED"}', 403],
      [REFUSAL, 503],
      ['{"message":"Service Unavailable"}', 503],
      ["{}", 200],
    ] as const) {
      const res = await answering(body, status)(CHANNEL);
      expect(res.status, body).toBe(status);
      expect(await res.text()).toBe(body);
    }
  });

  it("leaves a network failure as it is", async () => {
    const offline = throwingAppRefusal(async () => {
      throw new TypeError("Network request failed");
    });
    await expect(offline(CHANNEL)).rejects.toThrow(new TypeError("Network request failed"));
  });
});
