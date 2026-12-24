// @vitest-environment jsdom
/**
 * Changes that a slow device sends late, after an open page has already seen a
 * newer change of another device.
 *
 * The whole page renders over Photos' real library route and a fake data plane
 * (`album-fake-plane.tsx`) that keeps each change under the device that made it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { photoPath } from "../src/lib/photo-route";
import {
  announceChange,
  FakeEventSource,
  FakePlane,
  MEASURED,
  openPhotos,
  ScrollObserver,
  scrollToEnd,
  settle,
  streams,
  tileIds,
} from "./album-fake-plane";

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
const PHONE = "phone";
/** The phone's changes happen first and arrive last. */
const ON_THE_PHONE = "2026-12-02T10:00:00.000Z";
const ON_THE_COMPUTER = "2026-12-03T10:00:00.000Z";

let plane: FakePlane;
/** Every request of the page, as `METHOD path?query`. */
let asked: string[];
/** Answers the gateway gives in place of a route of Photos. */
let turnedAway: Array<{ path: RegExp; answer: () => Response }>;

beforeEach(() => {
  plane = new FakePlane();
  asked = [];
  turnedAway = [];
  streams.length = 0;
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  signedFetch.mockReset();
  signedFetch.mockImplementation((_creds: unknown, path: string, init?: RequestInit) => plane.signed(path, init));
  const answer = plane.browserFetch({
    runtimeConfig: {},
    gateway: (_method, path) => {
      const at = turnedAway.findIndex((t) => t.path.test(path));
      return at < 0 ? null : turnedAway.splice(at, 1)[0]!.answer();
    },
  });
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${input}`);
    return answer(input, init);
  });
  vi.stubGlobal("IntersectionObserver", ScrollObserver);
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(MEASURED);
  for (const level of ["log", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Photos p1 (newest) to p<count>, one a day back from 30 November 2026. */
function addDays(count: number): void {
  for (let i = 1; i <= count; i++) plane.addPhoto(`p${i}`, new Date(Date.UTC(2026, 10, 31 - i, 12)).toISOString());
}

async function hearChange(): Promise<void> {
  await announceChange();
  await settle(2);
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(element);
  });
  await settle(2);
}

/** Hold back the answers of the data server that `held` picks, until the returned function runs. */
function holdBack(held: (path: string) => boolean): () => void {
  const others = signedFetch.getMockImplementation()!;
  let answer!: () => void;
  const released = new Promise<void>((resolve) => (answer = resolve));
  signedFetch.mockImplementation(async (creds: unknown, path: string, init?: RequestInit) => {
    if (held(path)) await released;
    return others(creds, path, init);
  });
  return answer;
}

/** What the page shows, as its text. */
const text = () => document.body.textContent;
const openPhoto = () => screen.queryByTestId("photo-viewer")?.getAttribute("data-record-id") ?? null;

describe("changes that a slow device sends late", () => {
  it("shows three late photos in their places (PHOTOS-LIB-547)", async () => {
    addDays(3);
    await openPhotos();
    plane.addPhoto("added", "2026-12-03T09:00:00.000Z", { updatedAt: ON_THE_COMPUTER });
    await hearChange();
    expect(tileIds()).toEqual(["added", "p1", "p2", "p3"]);

    plane.addPhoto("late1", "2026-12-02T09:00:00.000Z", { updatedAt: ON_THE_PHONE, writer: PHONE });
    plane.addPhoto("late2", "2026-11-29T18:00:00.000Z", { updatedAt: ON_THE_PHONE, writer: PHONE });
    plane.addPhoto("late3", "2026-11-28T18:00:00.000Z", { updatedAt: ON_THE_PHONE, writer: PHONE });
    await hearChange();
    expect(tileIds()).toEqual(["added", "late1", "p1", "late2", "p2", "late3", "p3"]);
  });

  it("drops a photo whose deletion comes late (PHOTOS-LIB-548)", async () => {
    addDays(4);
    await openPhotos();
    plane.removeRecord("p3", ON_THE_COMPUTER);
    await hearChange();
    expect(tileIds()).toEqual(["p1", "p2", "p4"]);
    plane.removeRecord("p2", ON_THE_PHONE, PHONE);
    await hearChange();
    expect(tileIds()).toEqual(["p1", "p4"]);
  });

  it("drops a photo that a phone deleted before the page opened", async () => {
    addDays(3);
    plane.addPhoto("added", "2026-12-03T09:00:00.000Z", { updatedAt: ON_THE_COMPUTER });
    await openPhotos();
    plane.removeRecord("p2", ON_THE_PHONE, PHONE);
    await hearChange();
    expect(tileIds()).toEqual(["added", "p1", "p3"]);
  });

  it("drops a photo that went on the computer before another change of the same check", async () => {
    addDays(3);
    await openPhotos();
    plane.removeRecord("p1", "2026-12-02T09:00:00.000Z");
    plane.addPhoto("added", "2026-12-03T09:00:00.000Z", { updatedAt: ON_THE_COMPUTER });
    plane.addPhoto("late", "2026-12-02T09:00:00.000Z", { updatedAt: ON_THE_PHONE, writer: PHONE });
    await hearChange();
    expect(tileIds()).toEqual(["added", "late", "p2", "p3"]);
  });
});

describe("a check for changes", () => {
  it("brings more changes than one answer holds, in one check", async () => {
    addDays(2);
    plane.pageSize = 2;
    await openPhotos();
    for (let i = 1; i <= 3; i++) {
      plane.addPhoto(`c${i}`, `2026-12-02T1${i}:00:00.000Z`, { updatedAt: `2026-12-03T10:00:0${i}.000Z` });
      plane.addPhoto(`f${i}`, `2026-12-01T1${i}:00:00.000Z`, { updatedAt: `2026-12-02T10:00:0${i}.000Z`, writer: PHONE });
    }
    plane.changesAsked.length = 0;
    await hearChange();
    expect(tileIds()).toEqual(["c3", "c2", "c1", "f3", "f2", "f1", "p1", "p2"]);
    expect(plane.changesAsked).toHaveLength(3);
  });

  it("asks once when one answer holds more changes than a page, and no more follow", async () => {
    plane.pageSize = 2;
    await openPhotos();
    for (const id of ["a", "b", "c"]) {
      plane.addPhoto(id, "2026-12-02T10:00:00.000Z", { updatedAt: ON_THE_PHONE, writer: PHONE });
    }
    plane.changesAsked.length = 0;
    await hearChange();
    expect(tileIds()).toEqual(["a", "b", "c"]);
    expect(plane.changesAsked).toHaveLength(1);
  });

  it("stops after 20 answers, and goes on from there with the next check", async () => {
    plane.pageSize = 1;
    await openPhotos();
    for (let i = 10; i < 35; i++) {
      plane.addPhoto(`c${i}`, `2026-12-02T10:00:${i}.000Z`, { updatedAt: `2026-12-03T10:00:${i}.000Z` });
    }
    plane.changesAsked.length = 0;
    await hearChange();
    expect(tileIds()).toHaveLength(20);
    await hearChange();
    expect(tileIds()).toHaveLength(25);
    expect(plane.changesAsked).toHaveLength(25);
  });

  it("renews an expired session and asks again", async () => {
    addDays(2);
    await openPhotos();
    plane.addPhoto("late", "2026-12-02T09:00:00.000Z", { updatedAt: ON_THE_PHONE, writer: PHONE });
    turnedAway = [
      { path: /^\/api\/photos\/library\/changes$/, answer: () => Response.json({ message: "Unauthorized" }, { status: 401 }) },
      { path: /^\/api\/session\/refresh$/, answer: () => Response.json({ ok: true }) },
    ];
    await hearChange();
    expect(turnedAway).toEqual([]);
    expect(tileIds()).toEqual(["late", "p1", "p2"]);
  });
});

describe("an older data server", () => {
  const changesAsked = () => asked.filter((a) => a.startsWith("POST /api/photos/library/changes")).length;

  it("still tells an open page of new and deleted photos", async () => {
    plane.answersChanges = false;
    addDays(3);
    await openPhotos();
    plane.addPhoto("added", "2026-12-03T09:00:00.000Z", { updatedAt: ON_THE_COMPUTER });
    plane.removeRecord("p2", ON_THE_COMPUTER);
    await hearChange();
    expect(tileIds()).toEqual(["added", "p1", "p3"]);
    await hearChange();
    expect(changesAsked()).toBe(0);
  });

  it("is asked today's questions from the first refusal on, when it takes a newer one's place", async () => {
    addDays(3);
    await openPhotos();
    plane.answersChanges = false;
    plane.addPhoto("added", "2026-12-03T09:00:00.000Z", { updatedAt: ON_THE_COMPUTER });
    plane.removeRecord("p2", ON_THE_COMPUTER);
    await hearChange();
    expect(tileIds()).toEqual(["added", "p1", "p3"]);
    await hearChange();
    expect(changesAsked()).toBe(1);
  });
});

describe("Albums and the next photos that load at the same time", () => {
  it("leave the member able to scroll on to the end (PHOTOS-LIB-087)", async () => {
    addDays(12);
    plane.pageSize = 3;
    plane.addAlbum(BEACH, "Beach");
    plane.records.get("p12")!.albums.add(BEACH);
    await openPhotos();
    const answerAlbums = holdBack((path) => path.includes("&label="));
    await click(screen.getByRole("button", { name: "Albums" }));
    await click(screen.getByRole("button", { name: "Photos" }));
    await scrollToEnd();
    const answerThirdPage = holdBack((path) => path.includes("page_token"));
    await scrollToEnd();
    answerAlbums();
    await settle(2);
    answerThirdPage();
    await settle(2);
    expect(tileIds()).toHaveLength(9);
    await scrollToEnd();
    expect(tileIds()).toHaveLength(12);
  });
});

describe("a value that the data server cannot continue from", () => {
  /** Requests for the start of the library's list. */
  const listsRead = () => plane.listed.filter((q) => q.has("order") && !q.has("page_token") && !q.has("updated_after")).length;

  it("reads the list again once, with every photo that was on the page", async () => {
    addDays(9);
    plane.pageSize = 3;
    await openPhotos();
    await scrollToEnd();
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
    const before = listsRead();
    plane.access += 1;
    plane.addPhoto("late", "2026-11-28T18:00:00.000Z", { updatedAt: ON_THE_PHONE, writer: PHONE });
    plane.removeRecord("p2", ON_THE_PHONE, PHONE);
    plane.removeRecord("p4", ON_THE_PHONE, PHONE);
    await hearChange();
    // Six photos were loaded, and the reading goes on until it has the last of them.
    expect(tileIds()).toEqual(["p1", "late", "p3", "p5", "p6", "p7"]);
    expect(listsRead() - before).toBe(1);

    await hearChange();
    expect(listsRead() - before).toBe(1);
    await scrollToEnd();
    expect(tileIds()).toEqual(["p1", "late", "p3", "p5", "p6", "p7", "p8", "p9"]);
  });

  it("loads a page that the member asks for while the list is read again, right after the reading", async () => {
    addDays(9);
    plane.pageSize = 3;
    await openPhotos();
    plane.access += 1;
    plane.removeRecord("p2", ON_THE_PHONE, PHONE);
    const list = plane.signed.bind(plane);
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      if (path.startsWith("/data/records?") && !path.includes("page_token")) await held;
      return list(path, init);
    });
    await hearChange();
    await scrollToEnd();
    expect(tileIds()).toEqual(["p1", "p2", "p3"]);
    answer();
    await settle(2);
    expect(tileIds()).toEqual(["p1", "p3", "p4", "p5", "p6"]);
    await scrollToEnd();
    expect(tileIds()).toEqual(["p1", "p3", "p4", "p5", "p6", "p7", "p8", "p9"]);
  });

  it("drops a photo that went, although its page loads while the list is read again", async () => {
    addDays(9);
    plane.pageSize = 3;
    await openPhotos();
    // The page knows p5 from its change, before the page of p5 loads.
    plane.records.get("p5")!.updatedAt = ON_THE_COMPUTER;
    await hearChange();
    plane.access += 1;
    plane.removeRecord("p5", ON_THE_PHONE, PHONE);
    const answer = holdBack((path) => path.startsWith("/data/records?") && !path.includes("page_token"));
    await hearChange();
    await scrollToEnd();
    answer();
    await settle(2);
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p6", "p7"]);
  });

  it("keeps a page that loads while the albums' photos are read again", async () => {
    addDays(9);
    plane.pageSize = 3;
    plane.addAlbum(BEACH, "Beach");
    plane.records.get("p8")!.albums.add(BEACH);
    await openPhotos();
    await click(screen.getByRole("button", { name: "Albums" }));
    await click(screen.getByRole("button", { name: "Photos" }));
    plane.access += 1;
    const answer = holdBack((path) => path.startsWith("/data/records?") && path.includes("&label="));
    await hearChange();
    await scrollToEnd();
    answer();
    await settle(2);
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
    await scrollToEnd();
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"]);
  });

  it("drops a photo that went, although its page loads while the albums' photos are read again", async () => {
    addDays(9);
    plane.pageSize = 3;
    plane.addAlbum(BEACH, "Beach");
    for (const id of ["p5", "p8"]) plane.records.get(id)!.albums.add(BEACH);
    await openPhotos();
    // The page knows p5 from its album, before the page of p5 loads.
    await click(screen.getByRole("button", { name: "Albums" }));
    await click(screen.getByRole("button", { name: "Photos" }));
    plane.access += 1;
    plane.removeRecord("p5", ON_THE_PHONE, PHONE);
    const answer = holdBack((path) => path.startsWith("/data/records?") && path.includes("&label="));
    await hearChange();
    await scrollToEnd();
    answer();
    await settle(2);
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p6", "p7"]);
  });

  it("drops a photo that went, although its page was asked for before the fresh reading", async () => {
    addDays(9);
    plane.pageSize = 3;
    await openPhotos();
    const list = plane.signed.bind(plane);
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      const page = await list(path, init);
      if (path.includes("page_token")) await held;
      return page;
    });
    await scrollToEnd();
    plane.access += 1;
    plane.removeRecord("p5", ON_THE_PHONE, PHONE);
    await hearChange();
    answer();
    await waitFor(() => expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p6", "p7"]), { timeout: 5_000 });
  });

  it("starts over at the next check when a later page of the fresh reading fails, and misses no change", async () => {
    addDays(9);
    plane.pageSize = 3;
    await openPhotos();
    await scrollToEnd();
    plane.access += 1;
    const list = plane.signed.bind(plane);
    let busy = 1;
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      if (!path.includes("page_token") || busy-- <= 0) return list(path, init);
      // Both changes come after the first page was read.
      plane.removeRecord("p1", ON_THE_PHONE, PHONE);
      plane.addPhoto("late", "2026-11-29T18:00:00.000Z", { updatedAt: ON_THE_PHONE, writer: PHONE });
      return Response.json({ message: "Service Unavailable" }, { status: 503 });
    });
    await hearChange();
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
    await hearChange();
    expect(tileIds()).toEqual(["late", "p2", "p3", "p4", "p5", "p6"]);
  });

  it("shows no loading, no message and no gap meanwhile", async () => {
    addDays(3);
    await openPhotos();
    const before = text();
    plane.access += 1;
    const list = plane.signed.bind(plane);
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      if (path.startsWith("/data/records?")) await held;
      return list(path, init);
    });
    await hearChange();
    expect(text()).toBe(before);
    expect(tileIds()).toEqual(["p1", "p2", "p3"]);
    answer();
    await settle(2);
    expect(text()).toBe(before);
    expect(tileIds()).toEqual(["p1", "p2", "p3"]);
  });

  it("counts an album right whose photos have not all loaded in the grid", async () => {
    addDays(9);
    plane.pageSize = 3;
    plane.addAlbum(BEACH, "Beach");
    for (const id of ["p1", "p7", "p8"]) plane.records.get(id)!.albums.add(BEACH);
    await openPhotos();
    await click(screen.getByRole("button", { name: "Albums" }));
    const card = () => within(screen.getByRole("button", { name: "Open album Beach" }));
    expect(card().getByText("3 photos")).toBeTruthy();
    plane.access += 1;
    plane.removeRecord("p7", ON_THE_PHONE, PHONE);
    await hearChange();
    expect(card().getByText("2 photos")).toBeTruthy();
  });

  it("counts an album right that the member opens while the list is read again", async () => {
    addDays(9);
    plane.pageSize = 3;
    plane.addAlbum(BEACH, "Beach");
    for (const id of ["p1", "p7", "p8"]) plane.records.get(id)!.albums.add(BEACH);
    await openPhotos();
    plane.access += 1;
    const list = plane.signed.bind(plane);
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      if (path.startsWith("/data/records?") && path.includes("order=")) await held;
      return list(path, init);
    });
    await hearChange();
    await click(screen.getByRole("button", { name: "Albums" }));
    const card = () => within(screen.getByRole("button", { name: "Open album Beach" }));
    expect(card().queryByText(/^\d+ photo/)).toBeNull();
    answer();
    await settle(2);
    expect(card().getByText("3 photos")).toBeTruthy();
  });

  it("keeps a linked photo open that has not loaded in the grid", async () => {
    addDays(9);
    plane.pageSize = 3;
    window.history.replaceState(null, "", photoPath("p9"));
    await openPhotos();
    plane.access += 1;
    const seen = new Set<string | null>();
    const watch = new MutationObserver(() => seen.add(openPhoto()));
    watch.observe(document.body, { childList: true, subtree: true });
    await hearChange();
    watch.disconnect();
    expect(openPhoto()).toBe("p9");
    expect(seen.has(null)).toBe(false);
  });

  it("asks by time when the fresh value is refused too, and never reads the list in a loop", async () => {
    addDays(3);
    await openPhotos();
    const before = listsRead();
    const list = plane.signed.bind(plane);
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      const answer = await list(path, init);
      // Whatever value the page holds, the server's access has moved on by its next question.
      if (path === "/data/records/changes") plane.access += 1;
      return answer;
    });
    plane.access += 1;
    await hearChange();
    plane.addPhoto("added", "2026-12-03T09:00:00.000Z", { updatedAt: ON_THE_COMPUTER });
    for (let i = 0; i < 3; i++) await hearChange();
    expect(tileIds()).toEqual(["added", "p1", "p2", "p3"]);
    expect(listsRead() - before).toBe(1);
  });

  it("never asks for a value again after a refusal of that request itself", async () => {
    addDays(3);
    const list = plane.signed.bind(plane);
    let asks = 0;
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      if (path !== "/data/records/changes") return list(path, init);
      asks += 1;
      return Response.json({ error: "a field is wrong" }, { status: 400 });
    });
    await openPhotos();
    const before = listsRead();
    plane.addPhoto("added", "2026-12-03T09:00:00.000Z", { updatedAt: ON_THE_COMPUTER });
    for (let i = 0; i < 3; i++) await hearChange();
    expect(tileIds()).toEqual(["added", "p1", "p2", "p3"]);
    expect(asks).toBe(1);
    expect(listsRead()).toBe(before);
  });

  it.each([1, 2])("reads the list again when a busy cloud gave no value %i time(s)", async (times) => {
    addDays(3);
    const list = plane.signed.bind(plane);
    let busy = times;
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) =>
      path === "/data/records/changes" && busy-- > 0
        ? Response.json({ message: "Service Unavailable" }, { status: 503 })
        : list(path, init),
    );
    await openPhotos();
    expect(tileIds()).toEqual(["p1", "p2", "p3"]);
    for (let i = 1; i < times; i++) await hearChange();
    plane.addPhoto("late", "2026-11-29T18:00:00.000Z", { updatedAt: "2026-11-01T10:00:00.000Z", writer: PHONE });
    await hearChange();
    expect(tileIds()).toEqual(["p1", "late", "p2", "p3"]);
    const before = listsRead();
    plane.removeRecord("p3", "2026-11-02T10:00:00.000Z", PHONE);
    await hearChange();
    expect(tileIds()).toEqual(["p1", "late", "p2"]);
    expect(listsRead()).toBe(before);
  });

  it("keeps a photo out that the member deletes while the list is on its way", async () => {
    addDays(3);
    await openPhotos();
    plane.access += 1;
    const list = plane.signed.bind(plane);
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      const page = await list(path, init);
      if (path.startsWith("/data/records?")) await held;
      return page;
    });
    await hearChange();
    vi.stubGlobal("confirm", () => true);
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
      init?.method === "DELETE" ? Promise.resolve(Response.json({ ok: true })) : real(input, init),
    );
    await click(screen.getAllByTestId("photo-tile")[1]!);
    await click(screen.getByRole("button", { name: "Delete" }));
    expect(tileIds()).not.toContain("p2");
    answer();
    await settle(2);
    expect(tileIds()).toEqual(["p1", "p3"]);
  });
});
