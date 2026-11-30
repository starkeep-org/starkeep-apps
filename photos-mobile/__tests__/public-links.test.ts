/**
 * Public links from the phone (PHOTOS-MOB-120 to PHOTOS-MOB-132), against a
 * fake of the platform's public-share routes.
 */
import { describe, expect, it, vi } from "vitest";
import {
  canRetry,
  createLinkClient,
  expiryText,
  problemText,
  sharedAlbumIdsOf,
  type PhotosLink,
} from "../src/photos/public-links";

const BASE = "https://cloud.example";
const ALBUM = "4de58a3c4d2a33014de58a3c4d2a3301";
const SHARE_ID = "0b6f2a4e-1c3d-4e5f-8a9b-0c1d2e3f4a5b";

function share(source: object, overrides: object = {}) {
  return { id: SHARE_ID, linkToken: "tok", source, title: "Beach", createdAtMs: 1, expiresAtMs: 99, ...overrides };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function client(fetchImpl: (url: string, init: RequestInit) => Promise<Response>, syncOnce = vi.fn(async () => undefined)) {
  const fetchSpy = vi.fn(fetchImpl);
  return {
    fetch: fetchSpy,
    syncOnce,
    links: createLinkClient({
      channel: () => ({ baseUrl: BASE, fetch: fetchSpy as unknown as typeof fetch }),
      syncOnce,
    }),
  };
}

describe("listing links", () => {
  it("lists only albums' and photos' links, and whether Photos may publish", async () => {
    const { links, fetch } = client(async () =>
      json(200, {
        mayPublish: true,
        publicShares: [
          share({ kind: "label", key: "album", value: ALBUM }),
          share({ kind: "record", recordId: "r1" }, { id: "x" }),
          share({ kind: "label", key: "faces", value: "Alice" }, { id: "y" }),
        ],
      }),
    );
    const result = await links.list();
    expect(fetch).toHaveBeenCalledWith(`${BASE}/apps/photos/data/public-shares`, { method: "GET" });
    expect(result).toEqual({
      ok: true,
      value: {
        mayPublish: true,
        links: [
          expect.objectContaining({ albumId: ALBUM, photoId: null }),
          expect.objectContaining({ albumId: null, photoId: "r1" }),
        ],
      },
    });
  });

  it("says a signed-out phone needs to sign in, without asking anyone", async () => {
    const links = createLinkClient({ channel: () => null, syncOnce: async () => undefined });
    expect(await links.list()).toEqual({ ok: false, problem: { kind: "signed-out" } });
  });

  it("says the phone is offline when the cloud cannot be reached", async () => {
    const { links } = client(async () => {
      throw new TypeError("Network request failed");
    });
    expect(await links.list()).toEqual({ ok: false, problem: { kind: "offline" } });
  });
});

describe("making links", () => {
  it("makes an album's link as a label share", async () => {
    const { links, fetch } = client(async () =>
      json(201, { publicShare: share({ kind: "label", key: "album", value: ALBUM }) }),
    );
    const result = await links.createForAlbum(ALBUM, "Beach", "30d");
    expect(result.ok && result.value.albumId).toBe(ALBUM);
    const [, init] = fetch.mock.calls[0]!;
    expect(JSON.parse(init.body as string)).toEqual({
      source: { kind: "label", key: "album", value: ALBUM },
      title: "Beach",
      lifetime: "30d",
    });
  });

  it("syncs once and asks again for a photo not yet in the cloud", async () => {
    let calls = 0;
    const { links, syncOnce } = client(async () => {
      calls += 1;
      return calls === 1
        ? json(404, { error: "No such record to share" })
        : json(201, { publicShare: share({ kind: "record", recordId: "r1" }) });
    });
    const result = await links.createForPhoto("r1", "IMG_0099.jpg", "30d");
    expect(syncOnce).toHaveBeenCalledTimes(1);
    expect(result.ok && result.value.photoId).toBe("r1");
  });

  it("gives up after one retry, and offers to try again", async () => {
    const { links, syncOnce, fetch } = client(async () => json(404, { error: "No such record to share" }));
    const result = await links.createForPhoto("r1", "IMG_0099.jpg", "30d");
    expect(syncOnce).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ ok: false, problem: { kind: "not-in-cloud" } });
    if (!result.ok) {
      expect(problemText(result.problem)).toBe("This photo hasn't reached the cloud yet.");
      expect(canRetry(result.problem)).toBe(true);
    }
  });

  it("says whom to ask when Photos was not approved to publish", async () => {
    const { links } = client(async () => json(403, { error: "photos was not approved to publish public links" }));
    const result = await links.createForAlbum(ALBUM, "Beach", "30d");
    expect(result).toEqual({ ok: false, problem: { kind: "not-approved" } });
    if (!result.ok) {
      expect(problemText(result.problem)).toBe("Photos wasn't approved to publish links. Ask whoever runs Starkeep.");
      expect(canRetry(result.problem)).toBe(false);
    }
  });
});

describe("managing links", () => {
  it("changes the lifetime, replaces the address, and stops sharing", async () => {
    const { links, fetch } = client(async (_url, init) =>
      init.method === "DELETE" ? json(200, { deleted: SHARE_ID }) : json(200, { publicShare: share({ kind: "record", recordId: "r1" }) }),
    );
    await links.update(SHARE_ID, { lifetime: "7d" });
    await links.update(SHARE_ID, { rotateLink: true });
    expect(await links.stop(SHARE_ID)).toEqual({ ok: true, value: null });
    expect(fetch.mock.calls.map(([url, init]) => [url, init.method, init.body ?? null])).toEqual([
      [`${BASE}/apps/photos/data/public-shares/${SHARE_ID}`, "PATCH", JSON.stringify({ lifetime: "7d" })],
      [`${BASE}/apps/photos/data/public-shares/${SHARE_ID}`, "PATCH", JSON.stringify({ rotateLink: true })],
      [`${BASE}/apps/photos/data/public-shares/${SHARE_ID}`, "DELETE", null],
    ]);
  });

  it("gives the address cloud Photos serves to visitors", () => {
    const { links } = client(async () => json(200, {}));
    expect(links.addressOf({ linkToken: "abc" })).toBe(`${BASE}/apps/photos/p/abc`);
  });
});

describe("what the screens show", () => {
  const link = (albumId: string | null, expiresAtMs: number | null): PhotosLink => ({
    id: "i",
    albumId,
    photoId: albumId ? null : "r",
    linkToken: "t",
    title: "T",
    createdAtMs: 0,
    expiresAtMs,
  });

  it("marks only albums whose link still opens", () => {
    expect([...sharedAlbumIdsOf([link("a", 200), link("b", 50), link("c", null), link(null, 200)], 100)]).toEqual([
      "a",
      "c",
    ]);
  });

  it("reads the expiry", () => {
    const format = (ms: number) => `day ${ms}`;
    expect(expiryText(link("a", null), 100, format)).toBe("Never expires");
    expect(expiryText(link("a", 50), 100, format)).toBe("Expired");
    expect(expiryText(link("a", 200), 100, format)).toBe("Expires day 200");
  });

  it("explains each problem in plain words", () => {
    expect(problemText({ kind: "signed-out" })).toBe("Links need the cloud. Sign in to make one.");
    expect(problemText({ kind: "offline" })).toBe("Links need a connection.");
  });
});
