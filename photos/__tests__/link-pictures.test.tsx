// @vitest-environment jsdom
/**
 * The pictures that chats show for public links: which photo Photos sends, when
 * it sends, and that a link never waits long or fails because of its picture.
 *
 * `useAlbums`, the hook behind the whole page, runs over Photos' real routes, a
 * fake data plane and a fake cloud (`album-fake-plane.tsx`). One plane is one
 * computer. Two computers of a member are two planes with the same links.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useAlbums } from "../src/lib/use-albums";
import { CloudBusyError } from "../src/photos-lib/image-processing/link-picture";
import { FakePlane, settle, type FakeShare } from "./album-fake-plane";

const signedFetch = vi.fn();

vi.mock("@starkeep/app-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@starkeep/app-client")>();
  return {
    ...actual,
    loadAppCredentials: async () => ({ appId: "photos", hmacSecret: "s", dataServerUrl: "http://data.test" }),
    signedFetch: (...args: unknown[]) => signedFetch(...args),
  };
});

const BEACH = "b".repeat(32);
const TRIP = "c".repeat(32);
const LINK = { title: "Beach", lifetime: "30d" } as const;

let plane: FakePlane;

/** A computer that knows the album "Beach" with three photos, "pier" the newest. */
function computer(shares?: FakeShare[]): FakePlane {
  const made = new FakePlane();
  made.keepsPictures = true;
  made.addAlbum(BEACH, "Beach");
  made.addPhoto("dawn", "2026-06-01T06:00:00.000Z", { albums: [BEACH] });
  made.addPhoto("sunset", "2026-06-02T20:00:00.000Z", { albums: [BEACH] });
  made.addPhoto("pier", "2026-06-03T12:00:00.000Z", { albums: [BEACH] });
  made.addPhoto("home", "2026-06-04T12:00:00.000Z");
  if (shares) Object.assign(made, { shares });
  return made;
}

function use(next: FakePlane): void {
  plane = next;
  signedFetch.mockImplementation((_creds: unknown, path: string, init?: RequestInit) => next.signed(path, init));
  vi.stubGlobal("fetch", vi.fn(next.browserFetch({ runtimeConfig: {} })));
}

/** Choose the cover on another device, or before Photos opens. */
function putCover(on: FakePlane, recordId: string | null): void {
  on.tables.put("albums", { album_id: BEACH, title: "Beach", cover_record_id: recordId, created_at_ms: 1, deleted: false });
}

async function open(on: FakePlane = plane) {
  use(on);
  const { result, unmount } = renderHook(() => useAlbums(() => {}, () => {}));
  await settle();
  return { albums: result, close: unmount };
}
/** Opens Photos and waits a minute, on fake timers: longer than all tries of a check. */
async function openForAMinute(on: FakePlane): Promise<void> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  use(on);
  renderHook(() => useAlbums(() => {}, () => {}));
  await everyTry();
}
const beach = (albums: { current: ReturnType<typeof useAlbums> }) => albums.current.albums.find((a) => a.id === BEACH)!;
const sentPhotos = (on: FakePlane = plane) => on.pictures.map((p) => p.photoId);
const reads = () => plane.listed.length;

/** Waits until the member's last change is half a second old and its check is over. */
const checked = async () => {
  await act(() => new Promise((resolve) => setTimeout(resolve, 520)));
  await settle(4);
};
/** With fake timers: waits a minute, which is longer than all tries of a check. */
const everyTry = async () => {
  for (let i = 0; i < 60; i++) await act(() => vi.advanceTimersByTimeAsync(1_000));
};
/** The requests to the data server since the last `signedFetch.mockClear()`. */
const asked = (method: string, path: string) =>
  signedFetch.mock.calls.filter(([, to, init]) => ((init as RequestInit)?.method ?? "GET") === method && String(to).startsWith(path)).length;
/** Turns the first `times` changes of a picture away, as a busy cloud does. */
function busy(times: number): { tries: number } {
  const count = { tries: 0 };
  const answer = signedFetch.getMockImplementation()!;
  signedFetch.mockImplementation((creds: unknown, path: string, init?: RequestInit) =>
    init?.method === "PATCH" && path.startsWith("/data/public-shares/") && ++count.tries <= times
      ? Promise.resolve(Response.json({ message: "Service Unavailable" }, { status: 503 }))
      : answer(creds, path, init),
  );
  return count;
}

beforeEach(() => {
  signedFetch.mockReset();
  for (const method of ["log", "warn", "error", "debug"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  use(computer());
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a new link", () => {
  it("carries the album's chosen cover (PHOTOS-SHARE-1080)", async () => {
    putCover(plane, "sunset");
    const { albums } = await open();
    await act(() => albums.current.createLink(beach(albums), LINK));
    expect(plane.pictures).toEqual([{ by: "creation", photoId: "sunset" }]);
    expect(plane.shares[0]!.preview?.recordId).toBe("sunset");
  });

  it("carries the newest photo of an album without a cover, or whose cover left the album (PHOTOS-SHARE-061)", async () => {
    const { albums } = await open();
    await act(() => albums.current.createLink(beach(albums), LINK));
    use(computer());
    putCover(plane, "home");
    const other = await open();
    await act(() => other.albums.current.createLink(beach(other.albums), LINK));
    expect(sentPhotos()).toEqual(["pier"]);
  });

  it("to one photo carries that photo (PHOTOS-SHARE-1081)", async () => {
    const { albums } = await open();
    await act(() => albums.current.createPhotoLink("home", LINK));
    expect(plane.pictures).toEqual([{ by: "creation", photoId: "home" }]);
    expect(reads(), "reads of the library").toBe(0);
  });

  it("carries the cover that another device chose while the page stood open (PHOTOS-SHARE-1080)", async () => {
    putCover(plane, "sunset");
    const { albums } = await open();
    putCover(plane, "dawn");
    await act(() => albums.current.createLink(beach(albums), LINK));
    expect(sentPhotos()).toEqual(["dawn"]);
  });

  it("goes out after five seconds without its picture, which follows (PHOTOS-SHARE-1123)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // AbortSignal.timeout runs on a clock of its own.
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const limit = new AbortController();
      setTimeout(() => limit.abort(new Error("too late")), ms);
      return limit.signal;
    });
    let arrive = () => {};
    use(plane);
    const { result } = renderHook(() => useAlbums(() => {}, () => {}));
    await act(() => vi.advanceTimersByTimeAsync(100));
    plane.drawing = () => new Promise<void>((resolve) => (arrive = resolve));
    let done = false;
    void result.current.createPhotoLink("home", LINK).then(() => (done = true));
    await act(() => vi.advanceTimersByTimeAsync(4_800));
    expect(plane.shares).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(done).toBe(true);
    expect(plane.shares[0]!.preview).toBeNull();
    arrive();
    await act(() => vi.advanceTimersByTimeAsync(700));
    arrive();
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(plane.pictures).toEqual([{ by: "change", photoId: "home" }]);
  });

  it("goes out when the picture cannot be made (PHOTOS-SHARE-1123)", async () => {
    plane.drawing = () => {
      throw new Error("no");
    };
    const { albums } = await open();
    await act(() => albums.current.createLink(beach(albums), LINK));
    await checked();
    expect(plane.shares).toHaveLength(1);
    expect(plane.pictures).toEqual([]);
  });

  it("stays when the cloud refuses the picture, and Photos sends it no second time", async () => {
    plane.pictureError = "The preview picture holds more than the picture";
    const { albums } = await open();
    await act(() => albums.current.createLink(beach(albums), LINK));
    await checked();
    expect(plane.shares).toHaveLength(1);
    expect(plane.drawn).toEqual(["pier"]);
  });

  it("goes out without a picture after a try that failed", async () => {
    const { albums } = await open();
    plane.mayPublish = false;
    await act(() => albums.current.createPhotoLink("home", LINK).catch(() => {}));
    plane.mayPublish = true;
    const sent: unknown[] = [];
    const answer = signedFetch.getMockImplementation()!;
    signedFetch.mockImplementation((creds: unknown, path: string, init?: RequestInit) => {
      if (init?.method === "POST" && path === "/data/public-shares") sent.push(JSON.parse(String(init.body)));
      return answer(creds, path, init);
    });
    await act(() => albums.current.createPhotoLink("home", LINK));
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty("preview");
    await checked();
    expect(plane.pictures).toEqual([{ by: "change", photoId: "home" }]);
  });

  it("goes out with its picture while a file of the album still uploads (PHOTOS-SHARE-1084)", async () => {
    plane.sync = { uploads: true };
    const { albums } = await open();
    const start = performance.now();
    await act(() => albums.current.createLink(beach(albums), LINK));
    expect(performance.now() - start).toBeLessThan(5_000);
    expect(plane.pictures).toEqual([{ by: "creation", photoId: "pier" }]);
  });

  it("goes out without a picture from a paused computer, which may miss a newer cover (PHOTOS-SHARE-1123)", async () => {
    plane.sync = { behind: ["starkeep-drive", "photos"] };
    const { albums } = await open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(() => albums.current.createLink(beach(albums), LINK));
    expect(plane.shares).toHaveLength(1);
    await everyTry();
    expect({ synced: plane.synced, drawn: plane.drawn, sent: plane.pictures }).toEqual({ synced: 4, drawn: [], sent: [] });
  });

  it("works on a cloud that keeps no pictures", async () => {
    plane.keepsPictures = false;
    const { albums } = await open();
    await act(() => albums.current.createLink(beach(albums), LINK));
    await checked();
    expect(plane.shares).toHaveLength(1);
    expect(plane.pictures).toEqual([]);
  });
});

describe("a change by the member", () => {
  async function linked(cover: string | null = null) {
    putCover(plane, cover);
    const opened = await open();
    await act(() => opened.albums.current.createLink(beach(opened.albums), LINK));
    plane.pictures.length = plane.drawn.length = plane.synced = 0;
    return opened.albums;
  }

  it("of the cover sends the new cover (PHOTOS-SHARE-1110)", async () => {
    const albums = await linked("sunset");
    await act(() => albums.current.setCover(beach(albums), "pier"));
    await checked();
    expect(plane.pictures).toEqual([{ by: "change", photoId: "pier" }]);
    expect(plane.synced).toBe(1);
  });

  it("of the cover twice in a row ends with the second one", async () => {
    const albums = await linked("sunset");
    await act(async () => {
      await Promise.all([albums.current.setCover(beach(albums), "pier"), albums.current.setCover(beach(albums), "dawn")]);
    });
    await checked();
    expect(plane.shares[0]!.preview?.recordId).toBe([...plane.albums.values()][0]!.coverRecordId);
  });

  it("that takes the shown photo out of the album sends another one (PHOTOS-SHARE-1111)", async () => {
    const albums = await linked();
    await act(() => albums.current.removeMembers(beach(albums), ["pier"]));
    await checked();
    expect(sentPhotos()).toEqual(["sunset"]);
  });

  it("that takes a new cover out of the album again sends another one", async () => {
    const albums = await linked("sunset");
    await act(() => albums.current.setCover(beach(albums), "dawn"));
    await checked();
    await act(() => albums.current.removeMembers(beach(albums), ["dawn"]));
    await checked();
    expect(sentPhotos()).toEqual(["dawn", "pier"]);
  });

  it("that takes out the photo which another device put into the picture sends another one", async () => {
    const albums = await linked("sunset");
    putCover(plane, "dawn");
    plane.shares[0]!.preview = { recordId: "dawn", version: "phone" };
    await act(() => albums.current.removeMembers(beach(albums), ["dawn"]));
    await checked();
    expect(sentPhotos()).toEqual(["pier"]);
  });

  it("that empties the album removes the picture", async () => {
    const albums = await linked();
    await act(() => albums.current.removeMembers(beach(albums), ["pier", "sunset", "dawn"]));
    await checked();
    expect(plane.pictures).toEqual([{ by: "change", photoId: null }]);
  });

  it("that fills an empty album gives its link a picture", async () => {
    const albums = await linked();
    await act(() => albums.current.removeMembers(beach(albums), ["pier", "sunset", "dawn"]));
    await checked();
    plane.pictures.length = 0;
    await act(() => albums.current.addMembers(beach(albums), ["dawn"]));
    await checked();
    await act(() => albums.current.addMembers(beach(albums), ["pier"]));
    await checked();
    expect(plane.pictures).toEqual([{ by: "change", photoId: "dawn" }]);
  });

  it("that deletes the shown photo sends another one", async () => {
    const albums = await linked();
    plane.removeRecord("pier", "2026-12-09T10:00:00.000Z");
    act(() => albums.current.photoDeleted("pier"));
    await checked();
    expect(sentPhotos()).toEqual(["sunset"]);
  });

  it("that the picture does not show costs one read of the links and one sync, and sends nothing", async () => {
    const albums = await linked("sunset");
    signedFetch.mockClear();
    await act(() => albums.current.removeMembers(beach(albums), ["pier"]));
    await checked();
    expect({ links: asked("GET", "/data/public-shares"), synced: plane.synced }).toEqual({ links: 1, synced: 1 });
    act(() => albums.current.photoDeleted("home"));
    await checked();
    expect(plane.drawn).toEqual([]);
  });

  it("to an album without a link reads the links once and does not sync", async () => {
    const { albums } = await open();
    signedFetch.mockClear();
    await act(() => albums.current.setCover(beach(albums), "dawn"));
    await checked();
    expect({ links: asked("GET", "/data/public-shares"), synced: plane.synced }).toEqual({ links: 1, synced: 0 });
  });

  it("two hundred times in a row leads to one check after the last one", async () => {
    const albums = await linked("sunset");
    signedFetch.mockClear();
    await act(async () => {
      for (let i = 0; i < 200; i++) {
        plane.addPhoto(`more-${i}`, "2026-06-01T07:00:00.000Z");
        await albums.current.addMembers(beach(albums), [`more-${i}`]);
      }
      await albums.current.setCover(beach(albums), "pier");
    });
    expect(asked("GET", "/data/public-shares"), "reads of the links before the last change").toBe(0);
    await checked();
    expect({ links: asked("GET", "/data/public-shares"), synced: plane.synced }).toEqual({ links: 1, synced: 1 });
    expect(sentPhotos()).toEqual(["pier"]);
  });

  it("during a check gets a check of its own after it, never beside it", async () => {
    const albums = await linked("sunset");
    let running = 0;
    let most = 0;
    plane.drawing = async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 900));
      running -= 1;
    };
    await act(() => albums.current.setCover(beach(albums), "pier"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    await act(() => albums.current.setCover(beach(albums), "dawn"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 2_000)));
    expect({ sent: sentPhotos(), most }).toEqual({ sent: ["pier", "dawn"], most: 1 });
  });

  it("that puts the chosen cover back into the album sends the cover again", async () => {
    const albums = await linked("sunset");
    await act(() => albums.current.removeMembers(beach(albums), ["sunset"]));
    await checked();
    await act(() => albums.current.addMembers(beach(albums), ["sunset"]));
    await checked();
    expect(sentPhotos()).toEqual(["pier", "sunset"]);
  });

  it("of the cover reaches a link that another device made while the page stood open (PHOTOS-SHARE-1110)", async () => {
    const { albums } = await open();
    plane.addAlbumLink(BEACH, "Beach").preview = { recordId: "pier", version: "other" };
    await act(() => albums.current.setCover(beach(albums), "dawn"));
    await checked();
    expect(sentPhotos()).toEqual(["dawn"]);
  });

  it("that gives an expired link a longer life sends the photo that the album shows now", async () => {
    Object.assign(plane.addAlbumLink(BEACH, "Beach"), { preview: { recordId: "pier", version: "old" }, expiresAtMs: 1 });
    putCover(plane, "sunset");
    const { albums } = await open();
    expect(sentPhotos()).toEqual([]);
    await act(() => albums.current.changeLinkLifetime(albums.current.linkOf(BEACH)!, "30d"));
    await checked();
    expect(sentPhotos()).toEqual(["sunset"]);
  });

  it("reaches the link although the busy cloud turns the first try away", async () => {
    const albums = await linked("sunset");
    const cloud = busy(1);
    await act(() => albums.current.setCover(beach(albums), "pier"));
    await checked();
    expect(sentPhotos()).toEqual([]);
    await act(() => new Promise((resolve) => setTimeout(resolve, 1_100)));
    expect({ sent: sentPhotos(), tries: cloud.tries }).toEqual({ sent: ["pier"], tries: 2 });
  });

  it("stops after three tries on a cloud that stays busy, and the member sees no error", async () => {
    const albums = await linked("sunset");
    const cloud = busy(Infinity);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(() => albums.current.setCover(beach(albums), "pier"));
    await everyTry();
    expect(cloud.tries).toBe(3);
    expect(albums.current.error).toBeNull();
    expect(plane.shares[0]!.preview?.recordId).toBe("sunset");
  });

  it("leaves the shown link in place when a busy cloud answers the check alone", async () => {
    const albums = await linked("sunset");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    plane.cloud = "busy";
    await act(() => albums.current.setCover(beach(albums), "pier"));
    await everyTry();
    expect(albums.current.linkedAlbumIds.has(BEACH)).toBe(true);
    expect(albums.current.linkOf(BEACH)).not.toBeNull();
  });

  it("keeps the old picture while the new photo has none", async () => {
    const albums = await linked("sunset");
    plane.undrawable.add("pier");
    await act(() => albums.current.setCover(beach(albums), "pier"));
    await checked();
    expect(plane.shares[0]!.preview?.recordId).toBe("sunset");
  });
});

describe("an opening of Photos", () => {
  /** The links of a member whose two albums and one photo were shared before the update. */
  function olderLinks(): void {
    plane.addAlbum(TRIP, "Trip");
    plane.addPhoto("train", "2026-05-01T06:00:00.000Z", { albums: [TRIP] });
    for (const share of [plane.addAlbumLink(BEACH, "Beach"), plane.addAlbumLink(TRIP, "Trip")]) share.preview = null;
    plane.shares.push({ ...plane.shares[0]!, id: "00000000-0000-0000-0000-0000000000aa", source: { kind: "record", recordId: "home" } });
  }

  it("sends one picture for each older link, one after another (PHOTOS-SHARE-1113)", async () => {
    olderLinks();
    let running = 0;
    let most = 0;
    plane.drawing = async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
    };
    await open();
    await settle();
    expect(sentPhotos()).toEqual(["pier", "train", "home"]);
    expect(most).toBe(1);
  });

  it("with every picture current reads the shown photos once and sends nothing", async () => {
    olderLinks();
    const first = await open();
    await settle();
    first.close();
    plane.pictures.length = plane.drawn.length = plane.listed.length = plane.synced = 0;
    await open();
    expect(plane.listed.map((q) => q.get("where"))).toEqual([JSON.stringify({ id: { in: ["pier", "train", "home"] } })]);
    expect({ sent: plane.pictures, drawn: plane.drawn, synced: plane.synced }).toEqual({ sent: [], drawn: [], synced: 0 });
  });

  it("asks nothing more for a member without links, or on a cloud that keeps no pictures", async () => {
    const first = await open();
    first.close();
    plane.keepsPictures = false;
    plane.addAlbumLink(BEACH, "Beach");
    await open();
    expect({ reads: reads(), synced: plane.synced, sent: plane.pictures }).toEqual({ reads: 0, synced: 0, sent: [] });
  });

  it("keeps the shown photo when newer ones join the album", async () => {
    plane.addAlbumLink(BEACH, "Beach").preview = null;
    (await open()).close();
    plane.addPhoto("newest", "2026-07-01T12:00:00.000Z", { albums: [BEACH] });
    await open();
    expect(sentPhotos()).toEqual(["pier"]);
  });

  it("checks to the end when the first look at the photos gets no answer", async () => {
    olderLinks();
    const answer = signedFetch.getMockImplementation()!;
    let first = true;
    use(plane);
    signedFetch.mockImplementation((creds: unknown, path: string, init?: RequestInit) => {
      const turnAway = first && path.startsWith("/data/records?") && path.includes("where=");
      if (turnAway) first = false;
      return turnAway ? Promise.resolve(new Response(null, { status: 503 })) : answer(creds, path, init);
    });
    renderHook(() => useAlbums(() => {}, () => {}));
    await settle(12);
    expect(first).toBe(false);
    expect(sentPhotos()).toEqual(["pier", "train", "home"]);
  });

  it("tries a link that fails once, and goes on with the next", async () => {
    olderLinks();
    plane.undrawable.add("pier");
    plane.drawing = (id) => {
      if (id === "train") throw new Error("no");
    };
    const { albums } = await open();
    await settle();
    await act(() => albums.current.reloadLinks());
    await settle();
    expect(plane.drawn).toEqual(["pier", "train", "home"]);
    expect(sentPhotos()).toEqual(["home"]);
  });

  it("leaves expired links alone", async () => {
    Object.assign(plane.addAlbumLink(BEACH, "Beach"), { preview: null, expiresAtMs: 1 });
    await open();
    expect({ reads: reads(), sent: plane.pictures }).toEqual({ reads: 0, sent: [] });
  });
});

describe("two computers of one member", () => {
  let first: FakePlane;
  let second: FakePlane;

  beforeEach(async () => {
    first = computer();
    first.addAlbumLink(BEACH, "Beach").preview = null;
    second = computer(first.shares);
    (await open(first)).close();
    expect(sentPhotos(first)).toEqual(["pier"]);
  });
  const allSent = () => [...sentPhotos(first), ...sentPhotos(second)];

  it("send nothing more once both know the album", async () => {
    for (const on of [second, first, second, first]) (await open(on)).close();
    expect(allSent()).toEqual(["pier"]);
  });

  it("send nothing old from the one that slept: it syncs first", async () => {
    putCover(first, "sunset");
    (await open(first)).close();
    expect(first.shares[0]!.preview?.recordId).toBe("sunset");
    second.sync = { bring: () => putCover(second, "sunset") };
    // The cover that the second one still knows.
    putCover(second, "dawn");
    (await open(second)).close();
    expect(second.synced).toBe(1);
    expect(sentPhotos(second)).toEqual([]);
  });

  it.each([
    ["photos stay behind", { behind: ["starkeep-drive"] }],
    ["covers stay behind", { behind: ["photos"] }],
  ])("send nothing from the one whose %s", async (_what, sync) => {
    putCover(second, "dawn");
    second.sync = sync;
    await openForAMinute(second);
    expect({ synced: second.synced, sent: sentPhotos(second) }).toEqual({ synced: 3, sent: [] });
  });

  it.each([
    ["a file still uploads", { uploads: true }],
    ["another app stays behind", { behind: ["other"] }],
  ])("still send while %s", async (_what, sync) => {
    putCover(second, "dawn");
    second.sync = sync;
    await open(second);
    await settle(2);
    expect(sentPhotos(second)).toEqual(["dawn"]);
  });

  /** The second computer slept: it knows the cover "dawn", and a sync brings "sunset". */
  async function asleep() {
    putCover(second, "dawn");
    second.sync = { bring: () => putCover(second, "sunset") };
    return (await open(second)).albums;
  }

  it("give a new link the cover that the one which slept did not know", async () => {
    first.shares.length = 0;
    const albums = await asleep();
    await act(() => albums.current.createLink(beach(albums), LINK));
    expect(second.pictures).toEqual([{ by: "creation", photoId: "sunset" }]);
  });

  it("give a longer lived link the cover that the one which slept did not know", async () => {
    Object.assign(first.shares[0]!, { preview: { recordId: "dawn", version: "old" }, expiresAtMs: 1 });
    const albums = await asleep();
    await act(() => albums.current.changeLinkLifetime(albums.current.linkOf(BEACH)!, "30d"));
    await checked();
    expect(sentPhotos(second)).toEqual(["sunset"]);
  });

  it("keep the picture of the faster one, whose cover the slower one learns of on its next try", async () => {
    putCover(second, "dawn");
    second.sync = { bring: () => second.synced === 2 && putCover(second, "sunset") };
    second.drawing = () => {
      first.shares[0]!.preview = { recordId: "sunset", version: "faster" };
    };
    await openForAMinute(second);
    expect({ drawn: second.drawn, synced: second.synced }).toEqual({ drawn: ["dawn"], synced: 2 });
    expect(first.shares[0]!.preview?.version).toBe("faster");
  });

  /** The phone chose "sunset" and sent its picture. This computer learns of the cover with its next sync. */
  const phoneActs = () => {
    first.shares[0]!.preview = { recordId: "sunset", version: "phone" };
  };

  it("keep a newer cover's picture that arrives while a busy cloud makes the other one wait", async () => {
    let chosen = false;
    second.sync = { bring: () => chosen && putCover(second, "sunset") };
    const { albums } = await open(second);
    const cloud = busy(1);
    await act(() => albums.current.setCover(beach(albums), "dawn"));
    await checked();
    expect(cloud.tries).toBe(1);
    chosen = true;
    phoneActs();
    await act(() => new Promise((resolve) => setTimeout(resolve, 1_300)));
    expect(first.shares[0]!.preview).toEqual({ recordId: "sunset", version: "phone" });
  });

  it("keep a newer cover's picture that arrives right after the sync", async () => {
    let syncs = 0;
    second.sync = { bring: () => (++syncs === 1 ? phoneActs() : putCover(second, "sunset")) };
    const { albums } = await open(second);
    await act(() => albums.current.setCover(beach(albums), "dawn"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 2_000)));
    expect(first.shares[0]!.preview).toEqual({ recordId: "sunset", version: "phone" });
  });

  it("end with the member's last cover when the other device's picture arrives first", async () => {
    const { albums } = await open(second);
    let once = true;
    second.drawing = () => {
      if (once) phoneActs();
      once = false;
    };
    await act(() => albums.current.setCover(beach(albums), "dawn"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 2_000)));
    expect(first.shares[0]!.preview?.recordId).toBe("dawn");
  });
});

describe("a check that the busy cloud interrupts", () => {
  /** Turns the first `times` requests away that `which` names. */
  function turnAway(times: number, which: (method: string, path: string) => boolean): void {
    const answer = signedFetch.getMockImplementation()!;
    let count = 0;
    signedFetch.mockImplementation((creds: unknown, path: string, init?: RequestInit) =>
      which(init?.method ?? "GET", path) && ++count <= times
        ? Promise.resolve(Response.json({ message: "Service Unavailable" }, { status: 503 }))
        : answer(creds, path, init),
    );
  }
  async function linkedBeach() {
    putCover(plane, "sunset");
    const { albums } = await open();
    await act(() => albums.current.createLink(beach(albums), LINK));
    plane.pictures.length = 0;
    return albums;
  }
  const wait = () => act(() => new Promise((resolve) => setTimeout(resolve, 4_500)));

  it("while it reads the links sends the picture on a later try", async () => {
    const albums = await linkedBeach();
    turnAway(3, (method, path) => method === "GET" && path.startsWith("/data/public-shares"));
    await act(() => albums.current.setCover(beach(albums), "pier"));
    await wait();
    expect(sentPhotos()).toEqual(["pier"]);
  });

  it("while it syncs sends the picture on a later try", async () => {
    const albums = await linkedBeach();
    plane.synced = 0;
    plane.sync = { get behind() { return plane.synced < 2 ? ["photos"] : []; } };
    await act(() => albums.current.setCover(beach(albums), "pier"));
    await wait();
    expect(sentPhotos()).toEqual(["pier"]);
  });

  it("while it makes the picture of a new link sends it on a later try (PHOTOS-SHARE-1123)", async () => {
    const { albums } = await open();
    let tries = 0;
    plane.drawing = () => {
      if (++tries <= 2) throw new CloudBusyError("busy");
    };
    await act(() => albums.current.createLink(beach(albums), LINK));
    expect(plane.shares[0]!.preview).toBeNull();
    await wait();
    expect({ tries, sent: plane.pictures }).toEqual({ tries: 3, sent: [{ by: "change", photoId: "pier" }] });
  });

  it("while it reads the photos sends the picture on a later try", async () => {
    const albums = await linkedBeach();
    turnAway(1, (method, path) => method === "GET" && path.startsWith("/data/records?"));
    await act(() => albums.current.setCover(beach(albums), "pier"));
    await wait();
    expect(sentPhotos()).toEqual(["pier"]);
  });
});
