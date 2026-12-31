/**
 * Public links from the phone (PHOTOS-MOB-120 to PHOTOS-MOB-132), against a
 * fake of the platform's public-share routes.
 */
import { describe, expect, it, vi } from "vitest";
import {
  BUSY_RETRY_MS,
  canRetry,
  changeLink,
  createLinkClient,
  expiryText,
  LINK_CHANGE_MS,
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
    expect(fetch).toHaveBeenCalledWith(`${BASE}/apps/photos/data/public-shares`, expect.objectContaining({ method: "GET" }));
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

describe("the address of a link", () => {
  const CUSTOM = "https://photos.example.com";
  const beach = share({ kind: "label", key: "album", value: ALBUM });
  const at = (base: string) => `${base}/apps/photos/p/tok`;

  /** A phone signed in at {@link BASE}, on a cloud whose main address a test changes. */
  function phoneOn(cloud: { mainBaseUrl?: unknown }) {
    return client(async (_url, init) =>
      init.method === "GET"
        ? json(200, { mayPublish: true, publicShares: [beach], ...cloud })
        : json(200, { publicShare: beach, ...cloud }),
    ).links;
  }

  it("starts with the cloud's custom domain on a phone that signed in at the cloudfront.net address (PHOTOS-MOB-1070)", async () => {
    const listed = phoneOn({ mainBaseUrl: CUSTOM });
    await listed.list();
    expect(listed.addressOf(beach)).toBe(at(CUSTOM));
    const made = phoneOn({ mainBaseUrl: CUSTOM });
    await made.createForAlbum(ALBUM, "Beach", "30d");
    expect(made.addressOf(beach)).toBe(at(CUSTOM));
    const replaced = phoneOn({ mainBaseUrl: CUSTOM });
    await replaced.update(SHARE_ID, { rotateLink: true });
    expect(replaced.addressOf(beach)).toBe(at(CUSTOM));
  });

  it("follows a new, a changed and a removed domain without a new sign-in (PHOTOS-MOB-1071, PHOTOS-MOB-1072)", async () => {
    const cloud: { mainBaseUrl?: unknown } = { mainBaseUrl: BASE };
    const links = phoneOn(cloud);
    const seen: string[] = [];
    for (const main of [BASE, CUSTOM, "https://files.example.org", BASE]) {
      cloud.mainBaseUrl = main;
      await links.list();
      seen.push(links.addressOf(beach));
    }
    expect(seen).toEqual([at(BASE), at(CUSTOM), at("https://files.example.org"), at(BASE)]);
  });

  it("returns to the address of the sign-in when the cloud stops naming one (PHOTOS-MOB-1072)", async () => {
    const cloud: { mainBaseUrl?: unknown } = { mainBaseUrl: CUSTOM };
    const links = phoneOn(cloud);
    await links.list();
    delete cloud.mainBaseUrl;
    await links.list();
    expect(links.addressOf(beach)).toBe(at(BASE));
  });

  it("is the address of the sign-in when the cloud names something that is no https address", async () => {
    const links = phoneOn({ mainBaseUrl: "http://photos.example.com" });
    await links.list();
    expect(links.addressOf(beach)).toBe(at(BASE));
  });

  it("keeps the last known address when a later read fails", async () => {
    let offline = false;
    const { links } = client(async () => {
      if (offline) throw new TypeError("Network request failed");
      return json(200, { mayPublish: true, publicShares: [beach], mainBaseUrl: CUSTOM });
    });
    await links.list();
    offline = true;
    await links.list();
    expect(links.addressOf(beach)).toBe(at(CUSTOM));
  });

  it("never shows one cloud's address after a sign-in at another cloud", async () => {
    let baseUrl = BASE;
    const links = createLinkClient({
      channel: () => ({
        baseUrl,
        fetch: (async () => json(200, { mayPublish: true, publicShares: [beach], mainBaseUrl: CUSTOM })) as typeof fetch,
      }),
      syncOnce: async () => undefined,
    });
    await links.list();
    baseUrl = "https://d2.cloudfront.net";
    expect(links.addressOf(beach)).toBe(at("https://d2.cloudfront.net"));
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

describe("a cloud that does not answer", () => {
  it("asks a busy cloud again, and reports it busy when it stays so", async () => {
    vi.useFakeTimers();
    try {
      let refusals = 1;
      const { links, fetch } = client(async () =>
        refusals-- > 0 ? json(503, { message: "Service Unavailable" }) : json(200, { mayPublish: true, publicShares: [] }),
      );
      const first = links.list();
      await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS[0]!);
      expect((await first).ok).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(2);

      refusals = Infinity;
      const second = links.list();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await second).toEqual({ ok: false, problem: { kind: "busy" } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("never sends a new link twice by itself", async () => {
    const { links, fetch } = client(async () => json(503, { message: "Service Unavailable" }));
    expect(await links.createForAlbum(ALBUM, "Beach", "30d")).toEqual({ ok: false, problem: { kind: "busy" } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("counts an answer that breaks off as a busy cloud, and sends no new link twice", async () => {
    vi.useFakeTimers();
    try {
      const { links, fetch } = client(async () => new Response('{"publicShare":{"id":', { status: 201 }));
      expect(await links.createForAlbum(ALBUM, "Beach", "30d")).toEqual({ ok: false, problem: { kind: "busy" } });
      expect(fetch).toHaveBeenCalledTimes(1);
      // Never "offline": "Delete album" would then go on without the list.
      const list = links.list();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await list).toEqual({ ok: false, problem: { kind: "busy" } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for a change as long as the cloud can still make it", async () => {
    vi.useFakeTimers();
    try {
      // The cloud ends a request after 30 seconds. Giving up before that would
      // leave a link that Photos knows nothing of.
      const { links } = client(async () => {
        await new Promise((resolve) => setTimeout(resolve, 29_000));
        return json(201, { publicShare: share({ kind: "label", key: "album", value: ALBUM }) });
      });
      const created = links.createForAlbum(ALBUM, "Beach", "30d");
      await vi.advanceTimersByTimeAsync(60_000);
      expect((await created).ok).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives up on a request that never answers", async () => {
    vi.useFakeTimers();
    try {
      const { links } = client(() => new Promise<Response>(() => undefined));
      const created = links.createForAlbum(ALBUM, "Beach", "30d");
      await vi.advanceTimersByTimeAsync(LINK_CHANGE_MS);
      expect(await created).toEqual({ ok: false, problem: { kind: "busy" } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("withdraws a request that ran out of time, and does not send it again", async () => {
    vi.useFakeTimers();
    try {
      const { links, fetch } = client(() => new Promise<Response>(() => undefined));
      const replaced = links.update("a", { rotateLink: true });
      await vi.advanceTimersByTimeAsync(LINK_CHANGE_MS);
      expect(fetch.mock.calls[0]![1]!.signal!.aborted).toBe(true);
      expect(await replaced).toEqual({ ok: false, problem: { kind: "busy" } });
      await vi.advanceTimersByTimeAsync(10 * LINK_CHANGE_MS);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("changing the links of an album", () => {
  const two = [
    share({ kind: "label", key: "album", value: ALBUM }, { id: "a", linkToken: "a", expiresAtMs: 99 }),
    share({ kind: "label", key: "album", value: ALBUM }, { id: "b", linkToken: "b", expiresAtMs: null }),
  ];
  /** The requests that change something, as "METHOD id". */
  function recorder(shares = two, onDelete: () => Response = () => json(200, {})) {
    const changes: string[] = [];
    const { links } = client(async (url, init) => {
      if (init.method === "GET") return json(200, { mayPublish: true, publicShares: shares });
      changes.push(`${init.method} ${url.split("/").at(-1)}`);
      return init.method === "DELETE" ? onDelete() : json(200, { publicShare: shares[0] });
    });
    return { links, changes };
  }
  const album = { kind: "album", albumId: ALBUM } as const;

  it("counts a link that is already gone as stopped", async () => {
    const { links, changes } = recorder(two, () => json(404, { error: "Not found" }));
    expect((await changeLink(links, album, { kind: "stop" })).ok).toBe(true);
    expect(changes).toEqual(["DELETE a", "DELETE b"]);
  });

  it("leaves one address after a replacement, and gives every link a new lifetime", async () => {
    const { links, changes } = recorder();
    await changeLink(links, album, { kind: "replace", linkToken: "b" });
    expect(changes.splice(0)).toEqual(["DELETE a", "PATCH b"]);
    await changeLink(links, album, { kind: "lifetime", lifetime: "7d" });
    expect(changes).toEqual(["PATCH a", "PATCH b"]);
  });

  it("makes no second link, and leaves other albums' links alone", async () => {
    const { links, changes } = recorder();
    expect((await changeLink(links, album, { kind: "create", title: "Beach", lifetime: "30d" })).ok).toBe(true);
    await changeLink(links, { kind: "album", albumId: "0".repeat(32) }, { kind: "stop" });
    expect(changes).toEqual([]);
  });
});
