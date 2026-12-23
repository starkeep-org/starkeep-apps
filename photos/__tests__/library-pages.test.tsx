// @vitest-environment jsdom
/**
 * A library longer than one page: the grid loads the next photos while the
 * member scrolls, and no photo is lost or doubled, neither across pages nor
 * when a photo arrives, changes or goes meanwhile.
 *
 * The whole page renders over Photos' real library and album routes and a fake
 * data plane (`album-fake-plane.tsx`) whose pages hold three photos.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { photoPath } from "../src/lib/photo-route";
import {
  announceChange,
  collectUnhandledRejections,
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
const TRIP = "c".repeat(32);
/** After every change the library starts with. */
const LATER = "2026-12-02T10:00:00.000Z";
const LATER_STILL = "2026-12-03T10:00:00.000Z";

let plane: FakePlane;
/** Answers that the network holds back, by what the request asks for. */
let holds: Array<{ matches: (query: URLSearchParams) => boolean; until: Promise<void> }>;
/** Answers the gateway gives in place of Photos' library route. */
let turnedAway: Array<() => Response>;

beforeEach(() => {
  plane = new FakePlane();
  plane.pageSize = 3;
  holds = [];
  turnedAway = [];
  streams.length = 0;
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  signedFetch.mockReset();
  signedFetch.mockImplementation((_creds: unknown, path: string, init?: RequestInit) => plane.signed(path, init));
  vi.stubGlobal(
    "fetch",
    vi.fn(
      plane.browserFetch({
        runtimeConfig: {},
        gateway: (_method, path) => (path === "/api/photos/library" ? (turnedAway.shift()?.() ?? null) : null),
        delivery: async (path, query) => {
          if (path !== "/api/photos/library") return;
          await holds.find((h) => h.matches(query))?.until;
        },
      }),
    ),
  );
  vi.stubGlobal("IntersectionObserver", ScrollObserver);
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("confirm", () => true);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(MEASURED);
  for (const level of ["log", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Hold back the answers to matching requests until the returned function runs. */
function holdBack(matches: (query: URLSearchParams) => boolean): () => Promise<void> {
  let release!: () => void;
  const hold = { matches, until: new Promise<void>((resolve) => (release = resolve)) };
  holds.push(hold);
  return async () => {
    holds.splice(holds.indexOf(hold), 1);
    release();
    await settle(2);
  };
}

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

async function press(key: string): Promise<void> {
  await act(async () => {
    fireEvent.keyDown(window, { key });
  });
  await settle(2);
}

/** Let real time go by, for the pauses between retries. */
async function pass(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
  await settle(2);
}

/** What the gateway answers when every Lambda function is taken. */
const BUSY = () => Response.json({ message: "Service Unavailable" }, { status: 503 });

const openPhoto = () => screen.queryByTestId("photo-viewer")?.getAttribute("data-record-id") ?? null;
const gridIds = () => screen.queryAllByTestId("photo-tile").map((tile) => tile.getAttribute("data-record-id"));
const goToAlbums = () => click(screen.getByRole("button", { name: "Albums" }));
const albumCard = (title: string) => screen.getByRole("button", { name: `Open album ${title}` });
/** The requests for a page of the library, not for a change or an album. */
const pagesAsked = () => plane.listed.filter((q) => q.get("order") === "captured_at.desc,created_at.desc").length;

describe("scrolling through a library longer than one page", () => {
  it("brings the next photos at the end of the grid, until the last one (PHOTOS-LIB-087)", async () => {
    addDays(8);
    await openPhotos();
    expect(tileIds()).toEqual(["p1", "p2", "p3"]);
    await scrollToEnd();
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
    await scrollToEnd();
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]);
    await scrollToEnd();
    expect(pagesAsked()).toBe(3);
  });

  it("keeps one heading for a day that two pages share (PHOTOS-LIB-088)", async () => {
    vi.stubEnv("TZ", "America/New_York");
    localStorage.setItem("starkeep:photos:listLayout", JSON.stringify({ groupByDate: true }));
    // 24 November in New York runs from 05:00Z to 05:00Z, across two UTC days
    // and across the border between the first page and the second.
    plane.addPhoto("next-day", "2026-11-25T05:30:00.000Z");
    plane.addPhoto("late", "2026-11-25T04:30:00.000Z");
    plane.addPhoto("evening", "2026-11-25T01:00:00.000Z");
    plane.addPhoto("noon", "2026-11-24T17:00:00.000Z");
    plane.addPhoto("early", "2026-11-24T05:30:00.000Z");
    plane.addPhoto("day-before", "2026-11-24T04:30:00.000Z");
    await openPhotos();
    expect(tileIds()).toEqual(["next-day", "late", "evening"]);
    await scrollToEnd();
    expect(tileIds()).toEqual(["next-day", "late", "evening", "noon", "early", "day-before"]);
    expect(screen.getAllByText(/^November \d+, 2026$/).map((el) => el.textContent)).toEqual([
      "November 25, 2026",
      "November 24, 2026",
      "November 23, 2026",
    ]);
  });

  it("shows photos without a capture time at the end, each of them once", async () => {
    addDays(2);
    for (const n of [1, 2, 3, 4]) plane.addPhoto(`undated${n}`, null, { updatedAt: `2026-12-01T1${n}:00:00.000Z` });
    await openPhotos();
    await scrollToEnd();
    expect(tileIds()).toEqual(["p1", "p2", "undated4", "undated3", "undated2", "undated1"]);
  });

  it("shows photos taken at the same moment once each, across page borders", async () => {
    for (const id of ["a", "b", "c", "d", "e", "f", "g"]) plane.addPhoto(id, "2026-11-20T12:00:00.000Z");
    await openPhotos();
    await scrollToEnd();
    await scrollToEnd();
    expect(tileIds()).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
  });

  it("asks for a page once when the member reaches the end again before it arrives", async () => {
    addDays(8);
    await openPhotos();
    const deliver = holdBack((q) => q.has("cursor"));
    await scrollToEnd();
    await scrollToEnd();
    await deliver();
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
    expect(pagesAsked()).toBe(2);
  });

  it("goes on by itself when a busy cloud turns a page away, with no message at first", async () => {
    addDays(5);
    await openPhotos();
    turnedAway = [BUSY];
    await scrollToEnd();
    expect(tileIds()).toEqual(["p1", "p2", "p3"]);
    expect(screen.queryByRole("alert")).toBeNull();
    await pass(600);
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p5"]);
  });

  it("lets go of a page that it waits to ask for again when Photos closes", async () => {
    addDays(8);
    await openPhotos();
    turnedAway = [BUSY];
    await scrollToEnd();
    cleanup();
    // As after a test file ends: an update of the closed page would throw.
    vi.stubGlobal("window", undefined);
    const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 600));
    expect(await collectUnhandledRejections(wait)).toEqual([]);
  });

  it("says so while a page keeps failing, and drops the message once it arrives (PHOTOS-LIB-093)", async () => {
    addDays(5);
    await openPhotos();
    turnedAway = [BUSY, BUSY, BUSY];
    await scrollToEnd();
    await pass(1_600);
    expect(tileIds()).toEqual(["p1", "p2", "p3"]);
    expect(screen.getByRole("alert").textContent).toBe("Photos could not load more photos. Trying again…");
    await pass(2_100);
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p5"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps a selection while more photos load (PHOTOS-LIB-089)", async () => {
    addDays(5);
    await openPhotos();
    const tile = document.querySelector('[data-record-id="p2"]')!;
    await act(async () => {
      fireEvent.pointerEnter(tile, { pointerType: "mouse" });
    });
    await click(screen.getByRole("checkbox", { name: "Select p2.jpg" }));
    await scrollToEnd();
    expect(tileIds()).toHaveLength(5);
    expect(screen.getByRole("checkbox", { name: "Select p2.jpg" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("1 selected")).toBeTruthy();
  });
});

describe("a library that changes between two pages (PHOTOS-LIB-090)", () => {
  beforeEach(() => addDays(8));

  it("loses and doubles nothing when the last loaded photo is deleted", async () => {
    await openPhotos();
    plane.removeRecord("p3", LATER);
    await hearChange();
    await scrollToEnd();
    await scrollToEnd();
    expect(tileIds()).toEqual(["p1", "p2", "p4", "p5", "p6", "p7", "p8"]);
  });

  it("loses and doubles nothing when a photo ahead is deleted", async () => {
    await openPhotos();
    plane.removeRecord("p5", LATER);
    await hearChange();
    await scrollToEnd();
    await scrollToEnd();
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p6", "p7", "p8"]);
  });

  it("puts a newer photo in its place at once, and an older one when the member scrolls there", async () => {
    await openPhotos();
    plane.addPhoto("newest", "2026-12-01T12:00:00.000Z", { updatedAt: LATER });
    plane.addPhoto("between", "2026-11-29T18:00:00.000Z", { updatedAt: LATER });
    plane.addPhoto("older", "2026-11-26T18:00:00.000Z", { updatedAt: LATER });
    await hearChange();
    expect(tileIds()).toEqual(["newest", "p1", "between", "p2", "p3"]);
    await scrollToEnd();
    expect(tileIds()).toEqual(["newest", "p1", "between", "p2", "p3", "p4", "older", "p5"]);
    await scrollToEnd();
    expect(tileIds()).toEqual(["newest", "p1", "between", "p2", "p3", "p4", "older", "p5", "p6", "p7", "p8"]);
  });

  it("shows a photo once when its date moves it from a later page to the top", async () => {
    await openPhotos();
    Object.assign(plane.records.get("p6")!, { capturedAt: "2026-12-01T12:00:00.000Z", updatedAt: LATER });
    await hearChange();
    expect(tileIds()).toEqual(["p6", "p1", "p2", "p3"]);
    await scrollToEnd();
    await scrollToEnd();
    expect(tileIds()).toEqual(["p6", "p1", "p2", "p3", "p4", "p5", "p7", "p8"]);
  });

  it("shows a photo once when its date moves it from the top to a later page", async () => {
    await openPhotos();
    Object.assign(plane.records.get("p1")!, { capturedAt: "2026-11-26T18:00:00.000Z", updatedAt: LATER });
    await hearChange();
    expect(tileIds()).toEqual(["p2", "p3"]);
    await scrollToEnd();
    expect(tileIds()).toEqual(["p2", "p3", "p4", "p1", "p5"]);
    await scrollToEnd();
    expect(tileIds()).toEqual(["p2", "p3", "p4", "p1", "p5", "p6", "p7", "p8"]);
  });

  it("keeps the newer state of a photo that changed while its page was on the way", async () => {
    await openPhotos();
    const deliver = holdBack((q) => q.has("cursor"));
    await scrollToEnd();
    Object.assign(plane.records.get("p5")!, { capturedAt: "2026-12-01T12:00:00.000Z", updatedAt: LATER });
    await hearChange();
    await deliver();
    expect(tileIds()).toEqual(["p5", "p1", "p2", "p3", "p4", "p6"]);
  });

  it("leaves out a photo that was deleted while its page was on the way", async () => {
    await openPhotos();
    const deliver = holdBack((q) => q.has("cursor"));
    await scrollToEnd();
    plane.removeRecord("p5", LATER);
    await hearChange();
    await deliver();
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p6"]);
  });

  it("keeps a photo that was deleted and restored while its page was on the way", async () => {
    await openPhotos();
    const deliver = holdBack((q) => q.has("cursor"));
    await scrollToEnd();
    const p5 = plane.records.get("p5")!;
    plane.removeRecord("p5", LATER);
    await hearChange();
    plane.records.set("p5", { ...p5, updatedAt: LATER_STILL });
    plane.tombstones.delete("p5");
    await hearChange();
    await deliver();
    expect(tileIds()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
  });
});

describe("the check for changes in a long library", () => {
  it("brings nothing again when nothing changed, wherever the newest change sorts", async () => {
    // A camera roll arrives newest photo first, so older photos change last.
    for (let i = 1; i <= 9; i++) {
      plane.addPhoto(`p${i}`, `2026-11-${30 - i}T12:00:00.000Z`, { updatedAt: `2026-12-01T10:00:0${i}.000Z` });
    }
    await openPhotos();
    const list = plane.signed.bind(plane);
    const answers: unknown[] = [];
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      const answer = await list(path, init);
      answers.push(await answer.clone().json());
      return answer;
    });
    await hearChange();
    expect(answers).toMatchObject([{ records: [], deleted: [], hasMore: false }]);
  });

  it("starts at the library's newest change on an older data server", async () => {
    plane.answersChanges = false;
    // A camera roll arrives newest photo first, so older photos change last.
    for (let i = 1; i <= 9; i++) {
      plane.addPhoto(`p${i}`, `2026-11-${30 - i}T12:00:00.000Z`, { updatedAt: `2026-12-01T10:00:0${i}.000Z` });
    }
    await openPhotos();
    const before = plane.listed.length;
    await hearChange();
    const asked = plane.listed.slice(before);
    expect(asked.filter((q) => q.get("deleted") === null).map((q) => q.get("updated_after"))).toEqual([
      "2026-12-01T10:00:09.000Z",
    ]);
  });

  it("hears a change made between the two first requests", async () => {
    addDays(4);
    const list = plane.signed.bind(plane);
    let changed = false;
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      const answer = await list(path, init);
      if (path === "/data/records/changes" && !changed) {
        changed = true;
        plane.records.get("p4")!.capturedAt = "2026-12-01T12:00:00.000Z";
        plane.records.get("p4")!.updatedAt = LATER;
      }
      return answer;
    });
    await openPhotos();
    await hearChange();
    expect(tileIds()).toContain("p4");
  });
});

describe("albums in a long library (PHOTOS-SHARE-103)", () => {
  beforeEach(() => {
    addDays(9);
    plane.addAlbum(BEACH, "Beach");
    plane.addAlbum(TRIP, "Trip", 2);
    for (const id of ["p2", "p5", "p7", "p8", "p9"]) plane.records.get(id)!.albums.add(BEACH);
    for (const id of ["p8", "p1"]) plane.records.get(id)!.albums.add(TRIP);
  });

  it("counts every photo of an album before the member scrolled through the library", async () => {
    await openPhotos();
    await goToAlbums();
    expect(within(albumCard("Beach")).getByText("5 photos")).toBeTruthy();
    expect(within(albumCard("Trip")).getByText("2 photos")).toBeTruthy();
  });

  it("shows no count until it knows the album's photos", async () => {
    await openPhotos();
    const deliver = holdBack((q) => q.has("albums"));
    await goToAlbums();
    expect(within(albumCard("Beach")).queryByText(/photos?$/)).toBeNull();
    expect(within(albumCard("Beach")).getByText("Loading…")).toBeTruthy();
    await click(albumCard("Beach"));
    expect(screen.queryByText(/This album is empty/)).toBeNull();
    expect(screen.queryByText("1 photo")).toBeNull();
    await deliver();
    await settle();
    expect(screen.getByText("5 photos")).toBeTruthy();
  });

  it("shows the album's photos in the library's order, and leaves the library as far as it was", async () => {
    await openPhotos();
    await goToAlbums();
    await click(albumCard("Beach"));
    expect(gridIds()).toEqual(["p2", "p5", "p7", "p8", "p9"]);
    await click(screen.getByRole("button", { name: "Photos" }));
    expect(gridIds()).toEqual(["p1", "p2", "p3"]);
    await scrollToEnd();
    await scrollToEnd();
    expect(gridIds()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"]);
  });

  it("steps through the album's photos in the viewer, past the end of the loaded library", async () => {
    await openPhotos();
    await goToAlbums();
    await click(albumCard("Beach"));
    await click(screen.getAllByTestId("photo-tile")[0]!);
    for (const next of ["p5", "p7", "p8", "p9", "p9"]) {
      await press("ArrowRight");
      expect(openPhoto()).toBe(next);
    }
  });

  it("keeps a photo out that the member removes while the album's photos are on the way", async () => {
    await openPhotos();
    const deliver = holdBack((q) => q.has("albums"));
    await goToAlbums();
    await click(albumCard("Beach"));
    expect(gridIds()).toEqual(["p2"]);
    await act(async () => {
      fireEvent.pointerEnter(screen.getAllByTestId("photo-tile")[0]!, { pointerType: "mouse" });
    });
    await click(screen.getByRole("checkbox", { name: "Select p2.jpg" }));
    await click(screen.getByRole("button", { name: "Remove from album" }));
    await settle();
    expect(plane.records.get("p2")!.albums.has(BEACH)).toBe(false);
    await deliver();
    await settle();
    expect(gridIds()).toEqual(["p5", "p7", "p8", "p9"]);
  });

  it("reads the albums' photos once, however often the member comes back", async () => {
    await openPhotos();
    await goToAlbums();
    const asked = () => plane.listed.filter((q) => q.get("label") === "photos/album").length;
    // Seven memberships, three to a page.
    expect(asked()).toBe(3);
    await click(screen.getByRole("button", { name: "Photos" }));
    await goToAlbums();
    expect(asked()).toBe(3);
  });

  it("asks nothing more for albums once the whole library has loaded", async () => {
    plane.pageSize = 500;
    await openPhotos();
    await goToAlbums();
    expect(within(albumCard("Beach")).getByText("5 photos")).toBeTruthy();
    expect(plane.listed.some((q) => q.get("label") === "photos/album")).toBe(false);
  });

  it("keeps a deleted photo out when the album's photos arrive late", async () => {
    await openPhotos();
    const deliver = holdBack((q) => q.has("albums"));
    await goToAlbums();
    plane.removeRecord("p7", LATER);
    await hearChange();
    await deliver();
    await settle();
    expect(within(albumCard("Beach")).getByText("4 photos")).toBeTruthy();
  });
});

describe("the viewer in a long library", () => {
  it("goes on past the loaded photos to the oldest one (PHOTOS-LIB-091)", async () => {
    addDays(8);
    await openPhotos();
    await click(screen.getAllByTestId("photo-tile")[2]!);
    expect(openPhoto()).toBe("p3");
    for (const next of ["p4", "p5", "p6", "p7", "p8", "p8"]) {
      await press("ArrowRight");
      expect(openPhoto()).toBe(next);
    }
  });

  it("moves on once the next photos arrive, when the member asked before (PHOTOS-LIB-094)", async () => {
    addDays(8);
    await openPhotos();
    const deliver = holdBack((q) => q.has("cursor"));
    await click(screen.getAllByTestId("photo-tile")[2]!);
    await press("ArrowRight");
    expect(openPhoto()).toBe("p3");
    await deliver();
    expect(openPhoto()).toBe("p4");
  });

  it("moves on by one photo when the member asked twice before the next photos arrived", async () => {
    addDays(8);
    await openPhotos();
    const deliver = holdBack((q) => q.has("cursor"));
    await click(screen.getAllByTestId("photo-tile")[2]!);
    await press("ArrowRight");
    await press("ArrowRight");
    await deliver();
    expect(openPhoto()).toBe("p4");
  });

  it("stays on the photo that the member turned to while the next photos load", async () => {
    addDays(8);
    await openPhotos();
    const deliver = holdBack((q) => q.has("cursor"));
    await click(screen.getAllByTestId("photo-tile")[2]!);
    await press("ArrowRight");
    await press("ArrowLeft");
    await press("ArrowRight");
    expect(openPhoto()).toBe("p3");
    await deliver();
    expect(openPhoto()).toBe("p3");
  });

  it("stays closed when the member went Back while the next photos load", async () => {
    addDays(8);
    await openPhotos();
    const deliver = holdBack((q) => q.has("cursor"));
    await click(screen.getAllByTestId("photo-tile")[2]!);
    await press("ArrowRight");
    await act(async () => {
      window.history.back();
      await new Promise((r) => window.addEventListener("popstate", r, { once: true }));
    });
    await deliver();
    expect(openPhoto()).toBeNull();
  });

  it("goes on looking when the page that arrives brings no photo", async () => {
    addDays(8);
    await openPhotos();
    const deliver = holdBack((q) => q.has("cursor"));
    const real = globalThis.fetch;
    let empty = 1;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const answer = await real(input, init);
      const cursor = new URL(String(input), "http://photos.test").searchParams.get("cursor");
      if (cursor === null || empty-- <= 0) return answer;
      // The same place in the library under another name, so the next page goes on from it.
      return Response.json({ ...(await answer.json()), records: [], nextCursor: `${cursor} ` });
    });
    await click(screen.getAllByTestId("photo-tile")[2]!);
    await press("ArrowRight");
    await deliver();
    await settle();
    expect(openPhoto()).toBe("p4");
  });

  it("stays on a photo that the member is deleting while the next photos load", async () => {
    addDays(8);
    await openPhotos();
    const real = globalThis.fetch;
    let agree!: () => void;
    const agreed = new Promise<void>((resolve) => (agree = resolve));
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (init?.method !== "DELETE") return real(input, init);
      await agreed;
      return Response.json({ ok: true });
    });
    const deliver = holdBack((q) => q.has("cursor"));
    await click(screen.getAllByTestId("photo-tile")[2]!);
    await press("ArrowRight");
    await click(screen.getByRole("button", { name: "Delete" }));
    await deliver();
    expect(openPhoto()).toBe("p3");
    agree();
    await settle(2);
    expect(openPhoto()).toBeNull();
  });

  it("forgets the press once the page says that photos cannot load", async () => {
    addDays(8);
    await openPhotos();
    turnedAway = [BUSY, BUSY, BUSY];
    await click(screen.getAllByTestId("photo-tile")[2]!);
    await press("ArrowRight");
    await pass(1_600);
    expect(screen.getByRole("alert").textContent).toBe("Photos could not load more photos. Trying again…");
    await pass(2_100);
    expect(openPhoto()).toBe("p3");
    await press("ArrowRight");
    expect(openPhoto()).toBe("p4");
  });

  it("opens a link to a photo that has not loaded, and keeps the grid without it (PHOTOS-LIB-092)", async () => {
    addDays(8);
    window.history.replaceState(null, "", photoPath("p7"));
    await openPhotos();
    expect(openPhoto()).toBe("p7");
    expect(gridIds()).toEqual(["p1", "p2", "p3"]);
    await press("Escape");
    expect(openPhoto()).toBeNull();
    await scrollToEnd();
    await scrollToEnd();
    expect(gridIds()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]);
  });

  it("shows the grid for a link to a photo the library does not hold (PHOTOS-LIB-037)", async () => {
    addDays(8);
    window.history.replaceState(null, "", photoPath("gone"));
    await openPhotos();
    expect(openPhoto()).toBeNull();
    expect(window.location.pathname).toBe("/");
  });

  it("keeps a link's address while the cloud is busy, and opens the photo afterwards", async () => {
    addDays(8);
    window.history.replaceState(null, "", photoPath("p7"));
    const real = globalThis.fetch;
    let busy = 1;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
      String(input).includes("library?id=") && busy-- > 0 ? Promise.resolve(BUSY()) : real(input, init),
    );
    await openPhotos();
    expect(window.location.pathname).toBe(photoPath("p7"));
    await pass(600);
    expect(openPhoto()).toBe("p7");
  });

  it("closes when the open photo is deleted elsewhere (PHOTOS-LIB-038)", async () => {
    addDays(8);
    window.history.replaceState(null, "", photoPath("p7"));
    await openPhotos();
    expect(openPhoto()).toBe("p7");
    plane.removeRecord("p7", LATER);
    await hearChange();
    await settle();
    expect(openPhoto()).toBeNull();
    expect(window.location.pathname).toBe("/");
  });
});
