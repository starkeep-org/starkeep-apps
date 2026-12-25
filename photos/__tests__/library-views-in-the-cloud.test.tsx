// @vitest-environment jsdom
/**
 * Letting someone view your photos, in cloud Photos (STA-461).
 *
 * The whole page runs over Photos' real routes. Behind them stands a stand-in
 * for the cloud: two libraries with the same record ids, the list of views, and
 * the closed list of reads of a view, which refuses everything else as the
 * cloud does.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

vi.hoisted(() => {
  vi.stubEnv("STARKEEP_FORCE_REMOTE", "true");
  vi.stubEnv("STARKEEP_APP_CLIENT_MODE", "cloud");
  vi.stubEnv("STARKEEP_APP_BASE_PATH", "/apps/photos");
});

const signedFetch = vi.fn();

vi.mock("@starkeep/app-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@starkeep/app-client")>()),
  signedFetch: (...args: unknown[]) => signedFetch(...args),
}));
vi.mock("../src/lib/photos-route-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/photos-route-server")>()),
  authorizePhotosRoute: async () => ({
    fetch: (path: string, init?: RequestInit) => signedFetch({}, path, init),
  }),
}));

import { App } from "../app";
import { forgetViewCode, takeViewCode } from "../src/lib/view-code";
import { resetDerivationRequests } from "../src/lib/on-demand-derivation";
import * as albumRoutes from "../src/routes/albums";
import * as changesRoute from "../src/routes/photos/changes";
import * as libraryRoute from "../src/routes/photos/library";
import * as views from "../src/routes/views";
import type { PhotoRecord } from "../src/lib/data-server-client";
import { photoRecordToAppImage } from "../src/lib/photoRecordToAppImage";
import {
  FakeEventSource,
  FakePlane,
  MEASURED,
  OnScreenObserver,
  ScrollObserver,
  scrollToEnd,
  settle,
  tileIds,
} from "./album-fake-plane";

const VIEW = "22222222-2222-4222-8222-222222222222";
const WAITING = "33333333-3333-4333-8333-333333333333";
const OWNER = "sam@example.com";
const BEACH = "b".repeat(32);
const OLD = "c".repeat(32);

/** The parameters that the cloud takes in a view. */
const TAKES = ["limit", "page_token", "order", "include", "where", "label", "notLabel", "variant"];

let own: FakePlane;
let theirs: FakePlane;
let given: Array<{ id: string; viewerEmail: string | null; expiresAt: number | null }>;
let received: Array<{ id: string; ownerEmail: string }>;
/** What the cloud answers to a code. */
let onAccept: (code: string) => Response;
/** Every request of a view that reached the cloud. */
let asked: string[];
/** Every request that the browser sent, as `METHOD path`. */
let sent: string[];
/** The records whose smaller versions do not exist yet. */
let withoutSizes: Set<string>;
/** Answers a read of a view in place of the cloud, or answers null. */
let instead: (read: string) => Promise<Response> | null;
/** The captions of the own photos, by record id. */
let ownCaptions: Record<string, string>;
/** Holds an answer back, to count the requests under way. */
let delivery: () => Promise<void>;

async function cloud(path: string, init?: RequestInit): Promise<Response> {
  const url = new URL(path, "http://data.test");
  const method = init?.method ?? "GET";
  if (!url.pathname.startsWith("/data/library-views")) return own.signed(path, init);
  const [id, ...rest] = url.pathname.split("/").slice(3);
  if (!id) {
    if (method === "GET") return Response.json({ given, received });
    given.push({ id: WAITING, viewerEmail: null, expiresAt: Date.UTC(2027, 0, 5, 12) });
    return Response.json({ id: WAITING, code: "n3w-c0de", expiresAt: Date.UTC(2027, 0, 5, 12) });
  }
  if (id === "accept") return onAccept((JSON.parse(String(init!.body)) as { code: string }).code);
  if (rest.length === 0 && method === "DELETE") {
    given = given.filter((v) => v.id !== id);
    received = received.filter((v) => v.id !== id);
    return Response.json({ ended: id });
  }
  asked.push(`${method} /${rest.join("/")}${url.search}`);
  if (!received.some((v) => v.id === id)) {
    return Response.json({ error: "No such view", code: "NO_LIBRARY_VIEW" }, { status: 404 });
  }
  const read = `${method} /${rest.join("/")}`;
  const other = instead(read);
  if (other) return other;
  if (read === "GET /records" && [...url.searchParams.keys()].every((k) => TAKES.includes(k))) {
    return theirs.signed(`/data/records${url.search}`);
  }
  if (read === "POST /records/changes") return theirs.signed("/data/records/changes", init);
  const [, table] = /^GET \/app-rows\/(\w+)$/.exec(read) ?? [];
  const rows = table ? theirs.tables.rows(table) : [];
  if (table === "image_enriched" && url.searchParams.has("record")) {
    const own = rows.filter((r) => r.record_id === url.searchParams.get("record"));
    return Response.json({ rows: own.map(({ record_id, caption }) => ({ record_id, caption })), page_token: null });
  }
  if (table === "albums" && url.searchParams.size === 0) {
    const live = rows.filter((r) => !r.deleted);
    return Response.json({
      rows: live.map(({ album_id, title, cover_record_id, created_at_ms }) => ({
        album_id,
        title,
        cover_record_id,
        created_at_ms,
      })),
      page_token: null,
    });
  }
  return Response.json({ error: `a view does not open ${read}` }, { status: 400 });
}

/** The browser's `fetch`: the routes of views in process, and the rest as the album tests have it. */
function browser(): typeof fetch {
  const rest = own.browserFetch({
    runtimeConfig: { apiGatewayUrl: "https://gw.test", lambdaConcurrency: 10 },
    basePath: "/apps/photos",
  });
  const route = async (path: string, url: URL, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? "GET";
    const req = () =>
      new Request(url, {
        method,
        ...(init?.body ? { body: init.body as string, headers: { "Content-Type": "application/json" } } : {}),
      });
    if (path === "/api/session") return Response.json({ signedIn: true });
    if (path === "/api/library-views") return method === "GET" ? views.GET(req()) : views.POST(req());
    if (path === "/api/library-views/accept") return views.ACCEPT(req());
    const [, id = "", read] = /^\/api\/library-views\/([^/]+)(?:\/(.+))?$/.exec(path) ?? [];
    if (id && !read) return views.DELETE(req(), id);
    if (read === "library") return libraryRoute.GET(req(), id);
    if (read === "library/changes") return changesRoute.POST(req(), id);
    if (read === "albums") return albumRoutes.GET(req(), id);
    if (read?.startsWith("captions/")) return views.CAPTION(req(), id, read.slice("captions/".length));
    const [, photo = ""] = /^\/api\/photos\/([^/]+)$/.exec(path) ?? [];
    if (method === "GET" && own.records.has(photo)) {
      const list = (await (await own.signed("/data/records?include=metadata")).json()) as { records: PhotoRecord[] };
      const record = list.records.find((each) => each.id === photo)!;
      return Response.json({ image: photoRecordToAppImage(record, record.metadata!, { caption: ownCaptions[photo] }) });
    }
    if (!path.endsWith("/renditions")) return rest(url, init);
    // The sizes come ready, with the library in their address.
    const answer = await rest(new URL("/apps/photos/api/photos/renditions", url), init);
    const body = (await answer.json()) as {
      results: Array<{ recordId: string; decision: { ideal: Record<string, unknown> } }>;
    };
    for (const { recordId, decision } of body.results) {
      if (withoutSizes.has(recordId)) {
        decision.ideal = { available: false, state: "pending", longEdge: decision.ideal.longEdge };
      } else decision.ideal.url = `https://files.test/${id ? "theirs" : "own"}/${recordId}`;
    }
    return Response.json(body);
  };
  return async (input, init) => {
    const url = new URL(String(input), "https://photos.test");
    const path = url.pathname.replace(/^\/apps\/photos/, "");
    sent.push(`${init?.method ?? "GET"} ${path}`);
    const answer = await route(path, url, init);
    await delivery();
    return answer;
  };
}

/** Ends each request that a test left without an answer, because the page's line outlives the test. */
const hanging: Array<() => void> = [];
const hang = () => new Promise<Response>((resolve) => hanging.push(() => resolve(Response.json({}, { status: 500 }))));

beforeEach(() => {
  own = new FakePlane();
  theirs = new FakePlane();
  own.addPhoto("mine", "2026-11-01T10:00:00.000Z");
  own.addPhoto("both", "2026-11-02T10:00:00.000Z");
  theirs.addPhoto("both", "2026-11-02T10:00:00.000Z", { albums: [BEACH] });
  theirs.addPhoto("birthday", "2026-11-05T10:00:00.000Z", { albums: [BEACH] });
  theirs.addPhoto("older", "2026-10-01T10:00:00.000Z");
  theirs.addAlbum(BEACH, "Beach");
  theirs.addAlbum(OLD, "Old");
  theirs.tables.put("albums", { album_id: OLD, title: "Old", cover_record_id: null, created_at_ms: 1, deleted: true });
  theirs.addAlbumLink(BEACH, "Beach");
  theirs.tables.put("image_enriched", { record_id: "birthday", caption: "Grandma's 80th" });
  given = [];
  received = [{ id: VIEW, ownerEmail: OWNER }];
  asked = [];
  sent = [];
  withoutSizes = new Set();
  delivery = async () => {};
  instead = () => null;
  ownCaptions = {};
  localStorage.clear();
  onAccept = () => Response.json({ error: "No such link" }, { status: 404 });
  forgetViewCode();
  resetDerivationRequests();
  window.history.replaceState(null, "", "/apps/photos/");
  signedFetch.mockReset();
  signedFetch.mockImplementation((_creds: unknown, path: string, init?: RequestInit) => cloud(path, init));
  vi.stubGlobal("fetch", vi.fn(browser()));
  vi.stubGlobal("IntersectionObserver", OnScreenObserver);
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("confirm", () => true);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(MEASURED);
  for (const level of ["log", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

afterEach(async () => {
  cleanup();
  for (const answer of hanging.splice(0)) answer();
  await settle(1);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(() => {
  vi.unstubAllEnvs();
});

async function open(address = "/apps/photos/"): Promise<void> {
  window.history.replaceState(null, "", address);
  takeViewCode();
  render(<App />);
  await settle();
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(element);
  });
  await settle();
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const pictures = () => [...document.querySelectorAll("img")].map((img) => img.getAttribute("src") ?? "");
const inPlace = `/apps/photos/?view=${VIEW}`;

describe("sending and accepting the link", () => {
  it("says what a view includes before a link exists, then shows a link for one person with its last day (PHOTOS-SHARE-104)", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    await open();
    await click(button("Settings"));
    await click(button("Let someone view your photos"));
    const dialog = screen.getByRole("dialog", { name: "Let someone view your photos" });
    expect(dialog.textContent).toContain("Includes captions, albums, scans and screenshots");
    expect(sent).not.toContain("POST /api/library-views");
    await click(within(dialog).getByRole("button", { name: "Create link" }));
    const link = `${window.location.origin}/apps/photos/#view=n3w-c0de`;
    expect((within(dialog).getByRole("textbox") as HTMLInputElement).value).toBe(link);
    expect(dialog.textContent).toMatch(/one person, until .*2027/);
    await click(within(dialog).getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith(link);
  });

  it("asks before it opens anything, then shows the other member's photos under the address (PHOTOS-SHARE-105)", async () => {
    received = [];
    const codes: string[] = [];
    onAccept = (code) => {
      codes.push(code);
      received = [{ id: VIEW, ownerEmail: OWNER }];
      return Response.json(received[0]);
    };
    // The edge sends a signed-out member to the sign-in page, and the browser
    // keeps the code. The page puts it away there, and the sign-in returns to
    // the plain address.
    window.history.replaceState(null, "", "/apps/photos/sign-in#view=c0de");
    takeViewCode();
    expect(window.location.hash).toBe("");
    await open();
    expect(tileIds()).toEqual([]);
    expect(codes).toEqual([]);
    await click(button("Accept"));
    expect(codes).toEqual(["c0de"]);
    expect(screen.getByRole("heading", { name: OWNER })).toBeTruthy();
    expect(tileIds()).toEqual(["birthday", "both", "older"]);
    // The code is spent, so the next visit asks nothing.
    cleanup();
    await open();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });

  it("says why a link cannot start a view, and opens the own library (PHOTOS-SHARE-106)", async () => {
    const gone = "This link no longer works. It may have expired or been used.";
    for (const [status, message] of [
      [404, gone],
      [409, "This is your own link. Send it to the other person."],
    ] as const) {
      onAccept = () => Response.json({ error: "refused" }, { status });
      await open("/apps/photos/#view=c0de");
      await click(button("Accept"));
      expect(screen.getByRole("alert").textContent).toBe(message);
      await click(button("Open your photos"));
      expect(tileIds()).toEqual(["both", "mine"]);
      cleanup();
    }
  });

  it("opens the view when the click counted and its answer got lost", async () => {
    received = [];
    onAccept = () => {
      received = [{ id: VIEW, ownerEmail: OWNER }];
      return Response.json({ message: "Service Unavailable" }, { status: 503 });
    };
    await open("/apps/photos/#view=c0de");
    await click(button("Accept"));
    expect(screen.getByRole("heading", { name: OWNER })).toBeTruthy();
  });

  it("keeps the link for another try when the cloud does not answer", async () => {
    onAccept = () => Response.json({ message: "Service Unavailable" }, { status: 503 });
    await open("/apps/photos/#view=c0de");
    await click(button("Accept"));
    expect(screen.getByRole("alert").textContent).toBe("Photos could not accept the link. Try again.");
    expect(button("Accept")).toBeTruthy();
  });

  it("asks for a link that opens in a tab which already shows Photos", async () => {
    await open();
    await act(async () => {
      window.location.hash = "#view=c0de";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(button("Accept")).toBeTruthy();
    expect(window.location.hash).toBe("");
  });
});

describe("looking at another member's photos", () => {
  it("keeps them out of the own library, and in a place of their own behind the address (PHOTOS-SHARE-107)", async () => {
    await open();
    expect(tileIds()).toEqual(["both", "mine"]);
    expect(asked).toEqual([]);
    await click(button(OWNER));
    expect(tileIds()).toEqual(["birthday", "both", "older"]);
    // Both libraries hold "both", and each shows the file of its own.
    expect(pictures().length).toBeGreaterThan(0);
    expect(pictures().filter((src) => !src.includes("/theirs/"))).toEqual([]);
    await click(button("← Your photos"));
    expect(tileIds()).toEqual(["both", "mine"]);
    expect(pictures().filter((src) => !src.includes("/own/"))).toEqual([]);
  });

  it("opens a photo by its address, and Back returns to the place and then to the own library", async () => {
    await open();
    await click(button(OWNER));
    await click(document.querySelector<HTMLElement>('[data-record-id="both"]')!);
    expect(window.location.pathname + window.location.search).toBe(`/apps/photos/photo/both?view=${VIEW}`);
    expect(screen.getByTestId("photo-viewer").getAttribute("data-record-id")).toBe("both");
    const back = async () => {
      await act(async () => {
        window.history.back();
      });
      await settle();
    };
    await back();
    expect(screen.queryByTestId("photo-viewer")).toBeNull();
    expect(screen.getByRole("heading", { name: OWNER })).toBeTruthy();
    await back();
    expect(tileIds()).toEqual(["both", "mine"]);
  });

  it("brings a new photo and drops a deleted one within a minute (PHOTOS-SHARE-108)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open(inPlace);
    expect(tileIds()).toEqual(["birthday", "both", "older"]);
    theirs.addPhoto("new", "2026-11-09T10:00:00.000Z", { updatedAt: "2026-12-20T10:00:00.000Z" });
    theirs.removeRecord("both", "2026-12-20T10:00:01.000Z");
    sent.length = 0;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    await settle();
    expect(tileIds()).toEqual(["new", "birthday", "older"]);
    // While the place is open, only the place asks for changes.
    expect(sent.filter((request) => request.includes("/api/photos/"))).toEqual([]);
  });

  it("shows the caption as text (PHOTOS-SHARE-109)", async () => {
    await open(`/apps/photos/photo/birthday?view=${VIEW}`);
    const viewer = screen.getByTestId("photo-viewer");
    expect(viewer.textContent).toContain("Grandma's 80th");
    expect(viewer.querySelector("textarea, input")).toBeNull();
    // One request brings the caption, and nothing reads or writes the own library.
    expect(asked.filter((r) => r.includes("image_enriched"))).toEqual(["GET /app-rows/image_enriched?record=birthday"]);
    const elsewhere = sent.filter((request) => !request.includes(`/library-views/${VIEW}/`));
    expect(elsewhere.filter((request) => /\/api\/photos\/|local-data/.test(request))).toEqual([]);
    expect(sent.filter((request) => /^(PUT|PATCH|DELETE)/.test(request))).toEqual([]);
  });

  it("shows no other photo's caption when a caption cannot load", async () => {
    await open(`/apps/photos/photo/birthday?view=${VIEW}`);
    expect(screen.getByTestId("photo-viewer").textContent).toContain("Grandma's 80th");
    instead = (read) => (read.includes("image_enriched") ? Promise.resolve(Response.json({ error: "down" }, { status: 503 })) : null);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await settle();
    const viewer = screen.getByTestId("photo-viewer");
    expect(viewer.getAttribute("data-record-id")).toBe("both");
    expect(viewer.textContent).not.toContain("Grandma's 80th");
  });

  it("shows the albums without the deleted ones and without a word about links (PHOTOS-SHARE-110)", async () => {
    await open(inPlace);
    await click(button("Albums"));
    const albums = screen.getAllByRole("button", { name: /^Open album/ });
    expect(albums.map((el) => el.getAttribute("aria-label"))).toEqual(["Open album Beach"]);
    expect(albums[0]!.textContent).toContain("2 photos");
    expect(document.body.textContent).not.toMatch(/link/i);
    expect(screen.queryByRole("button", { name: "New album" })).toBeNull();
    await click(albums[0]!);
    expect(tileIds()).toEqual(["birthday", "both"]);
    expect(screen.queryByRole("button", { name: /Rename|Delete album|Public link/ })).toBeNull();

    // The other member changes the album, which changes no photo. The page
    // reads the albums anew the next time.
    theirs.records.get("both")!.albums.clear();
    await click(button("Photos"));
    await click(button("Albums"));
    expect(button("Open album Beach").textContent).toContain("1 photo");
  });

  it("offers no control that changes a photo (PHOTOS-SHARE-111)", async () => {
    await open(inPlace);
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    expect(screen.queryByRole("button", { name: /Upload|Add/ })).toBeNull();
    await click(button("Settings"));
    expect(document.body.textContent).not.toContain("Cover image");
    await click(button("Settings"));
    await click(document.querySelector<HTMLElement>('[data-record-id="birthday"]')!);
    const viewer = screen.getByTestId("photo-viewer");
    const controls = within(viewer).getAllByRole("button").map((el) => el.textContent);
    expect(controls).toEqual(["Info", "×", "×"]);
  });

  it("never makes a missing size of another member's photo, and does so for an own one (PHOTOS-SHARE-121)", async () => {
    withoutSizes = new Set(["birthday", "mine"]);
    const resizes = () => sent.filter((request) => request.endsWith("/api/resize"));
    await open(inPlace);
    expect(tileIds()).toContain("birthday");
    expect(resizes()).toEqual([]);
    await click(document.querySelector<HTMLElement>('[data-record-id="birthday"]')!);
    expect(resizes()).toEqual([]);
    cleanup();
    await open();
    expect(resizes()).toHaveLength(1);
  });
});

describe("seeing and ending a view", () => {
  it("names each viewer and each waiting link in Settings (PHOTOS-SHARE-117)", async () => {
    given = [
      { id: "44444444-4444-4444-8444-444444444444", viewerEmail: "bob@example.com", expiresAt: null },
      { id: WAITING, viewerEmail: null, expiresAt: Date.UTC(2027, 0, 5, 12) },
    ];
    await open();
    await click(button("Settings"));
    const menu = screen.getByRole("menu").textContent!;
    expect(menu).toContain("bob@example.com");
    expect(menu).toMatch(/Link not used yetExpires .*2027/);
    expect(screen.getAllByRole("button", { name: /^End: / })).toHaveLength(3);
  });

  it("ends another member's view (PHOTOS-SHARE-118)", async () => {
    given = [{ id: WAITING, viewerEmail: "bob@example.com", expiresAt: null }];
    await open();
    await click(button("Settings"));
    await click(button("End: bob@example.com"));
    expect(given).toEqual([]);
    expect(screen.getByRole("menu").textContent).not.toContain("bob@example.com");
  });

  it("takes the photos away and says so once the other member ended the view (PHOTOS-SHARE-118)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open(inPlace);
    expect(tileIds()).toHaveLength(3);
    received = [];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    await settle();
    expect(tileIds()).toEqual([]);
    expect(screen.getByRole("alert").textContent).toBe("This view has ended.");
  });

  it("stops viewing from the open place, and shows the own library as it was (PHOTOS-SHARE-119)", async () => {
    await open(inPlace);
    await click(button("Settings"));
    await click(button(`End: ${OWNER}`));
    expect(received).toEqual([]);
    expect(tileIds()).toEqual(["both", "mine"]);
    expect(screen.queryByRole("button", { name: OWNER })).toBeNull();
  });

  it("shows nothing of another library for an address of a view that nobody gave", async () => {
    await open(`/apps/photos/?view=${WAITING}`);
    expect(tileIds()).toEqual([]);
    expect(screen.getByRole("alert").textContent).toBe("This view has ended.");
  });

  it("offers no views on a cloud that is too old for them", async () => {
    signedFetch.mockImplementation((_creds: unknown, path: string, init?: RequestInit) => own.signed(path, init));
    await open();
    await click(button("Settings"));
    expect(tileIds()).toEqual(["both", "mine"]);
    expect(screen.getByRole("menu").textContent).not.toContain("Let someone view your photos");
  });
});

describe("another member's photos in the own timeline", { timeout: 20_000 }, () => {
  const SETTING = "Other people's photos";
  const CANNOT = `Photos of ${OWNER} could not load`;
  const inTimeline = () =>
    localStorage.setItem("starkeep:photos:listLayout", JSON.stringify({ othersPhotos: "timeline" }));
  const tile = (id: string) => document.querySelector<HTMLElement>(`[data-testid="photo-tile"][data-record-id="${id}"]`)!;
  const marked = () =>
    screen.queryAllByTestId("owner-mark").map((el) => el.closest("[data-record-id]")!.getAttribute("data-record-id"));
  const status = () => screen.queryAllByRole("status").map((el) => el.textContent);
  /** Second by second, because the page draws between two attempts. */
  const pass = async (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      await settle(1);
    }
    await settle(2);
  };

  it("stand there once the member chose so, with a mark, and the browser keeps the choice (PHOTOS-SHARE-112)", async () => {
    await open();
    await click(button("Settings"));
    const setting = screen.getByRole("combobox", { name: SETTING }) as HTMLSelectElement;
    expect(setting.value).toBe("separate");
    expect([...setting.options].map((o) => o.text)).toEqual(["Separate", "In my timeline"]);
    await act(async () => {
      fireEvent.change(setting, { target: { value: "timeline" } });
    });
    await settle();
    const all = ["birthday", "both", "mine", "older"];
    expect(tileIds()).toEqual(all);
    expect(marked()).toEqual(["birthday", "older"]);
    expect(screen.getAllByTestId("owner-mark")[0]!.textContent).toBe("s");
    for (const id of all) {
      const from = marked().includes(id) ? "theirs" : "own";
      expect(tile(id).querySelector("img")!.getAttribute("src")).toBe(`https://files.test/${from}/${id}`);
    }
    // The separate place has gone with its way in.
    expect(screen.queryByRole("button", { name: OWNER })).toBeNull();

    cleanup();
    await open();
    expect(tileIds()).toEqual(all);
    await click(tile("birthday"));
    const viewer = screen.getByTestId("photo-viewer");
    expect(viewer.textContent).toContain(OWNER);
    expect(viewer.textContent).toContain("Grandma's 80th");
    expect(window.location.search).toBe(`?view=${VIEW}`);
  });

  it("offers the setting only to a member who may view another member's photos", async () => {
    received = [];
    await open();
    await click(button("Settings"));
    expect(screen.queryByRole("combobox", { name: SETTING })).toBeNull();
  });

  it("returns to the separate place, and leaves it for the timeline, by the setting alone (PHOTOS-SHARE-126)", async () => {
    await open(inPlace);
    const choose = async (value: string) => {
      await click(button("Settings"));
      await act(async () => {
        fireEvent.change(screen.getByRole("combobox", { name: SETTING }), { target: { value } });
      });
      await settle();
    };
    await choose("timeline");
    expect(tileIds()).toEqual(["birthday", "both", "mine", "older"]);
    expect(window.location.pathname + window.location.search).toBe("/apps/photos");
    await choose("separate");
    expect(tileIds()).toEqual(["both", "mine"]);
    expect(button(OWNER)).toBeTruthy();
  });

  it("offer no control that writes, and get no missing size (PHOTOS-SHARE-123)", async () => {
    inTimeline();
    withoutSizes = new Set(["birthday", "older"]);
    await open();
    await click(tile("birthday"));
    const controls = () =>
      within(screen.getByTestId("photo-viewer")).getAllByRole("button").map((el) => el.textContent);
    expect(controls()).toEqual(["Info", "×", "×"]);
    expect(screen.getByTestId("photo-viewer").querySelector("textarea, input")).toBeNull();
    // A step leads to an own photo with every control, and back.
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await settle();
    expect(screen.getByTestId("photo-viewer").getAttribute("data-record-id")).toBe("both");
    expect(window.location.search).toBe("");
    expect(controls()).toEqual(["Info", "Share link…", "Delete", "×", "×"]);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await settle();
    expect(controls()).toEqual(["Info", "×", "×"]);
    expect(sent.filter((r) => /resize|^(PUT|PATCH|DELETE)|metadata/.test(r))).toEqual([]);
  });

  it("show the same photo once, with the own caption and controls (PHOTOS-SHARE-114)", async () => {
    inTimeline();
    ownCaptions = { both: "Mine to tell" };
    theirs.tables.put("image_enriched", { record_id: "both", caption: "Theirs to tell" });
    await open();
    expect(tileIds().filter((id) => id === "both")).toHaveLength(1);
    await click(tile("both"));
    const viewer = screen.getByTestId("photo-viewer");
    expect((viewer.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Mine to tell");
    expect(viewer.textContent).not.toContain("Theirs to tell");
    expect(viewer.textContent).not.toContain(OWNER);
    expect(within(viewer).getByRole("button", { name: "Delete" })).toBeTruthy();
  });

  it("stay out of a selection over a range (PHOTOS-SHARE-115)", async () => {
    inTimeline();
    theirs.addPhoto("between", "2026-11-01T20:00:00.000Z");
    await open();
    expect(tileIds()).toEqual(["birthday", "both", "between", "mine", "older"]);
    fireEvent.pointerEnter(tile("both"), { pointerType: "mouse" });
    await click(within(tile("both")).getByRole("checkbox"));
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    fireEvent.click(tile("mine"), { shiftKey: true });
    await settle(1);
    const selected = [...document.querySelectorAll("[data-selected]")].map((el) => el.getAttribute("data-record-id"));
    expect(selected).toEqual(["both", "mine"]);
    expect(document.body.textContent).toContain("2 selected");
  });

  it("come page by page, each once and in order (PHOTOS-SHARE-113)", async () => {
    inTimeline();
    vi.stubGlobal("IntersectionObserver", ScrollObserver);
    for (let i = 0; i < 12; i++) {
      own.addPhoto(`own${i}`, new Date(Date.UTC(2026, 8, 28 - i * 2, 10)).toISOString());
      theirs.addPhoto(`their${i}`, new Date(Date.UTC(2026, 8, 27 - i, 9)).toISOString());
    }
    own.pageSize = 4;
    theirs.pageSize = 3;
    const time = (id: string) => (own.records.get(id) ?? theirs.records.get(id))!.capturedAt!;
    await open();
    let before = tileIds();
    for (let i = 0; i < 20; i++) {
      await scrollToEnd();
      await settle(1);
      const now = tileIds();
      expect(now.slice(0, before.length)).toEqual(before);
      before = now;
    }
    const all = [...new Set([...own.records.keys(), ...theirs.records.keys()])];
    expect(before).toHaveLength(all.length);
    expect(before).toEqual(all.sort((a, b) => (time(a) < time(b) ? 1 : -1)));
  });

  it("leave the own photos alone while they cannot load, and join once they can (PHOTOS-SHARE-116)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    inTimeline();
    vi.stubGlobal("IntersectionObserver", ScrollObserver);
    own.pageSize = 1;
    let down = true;
    instead = () => (down ? Promise.resolve(Response.json({ error: "down" }, { status: 500 })) : null);
    await open();
    expect(tileIds()).toEqual(["both"]);
    await scrollToEnd();
    expect(tileIds()).toEqual(["both", "mine"]);
    await pass(5);
    expect(status()).toEqual([CANNOT]);
    down = false;
    await pass(31);
    expect(tileIds()).toEqual(["birthday", "both", "mine", "older"]);
    expect(status()).toEqual([]);
  });

  it("hold the timeline for ten seconds at most when their next page never comes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    inTimeline();
    vi.stubGlobal("IntersectionObserver", ScrollObserver);
    own.pageSize = 1;
    theirs.pageSize = 1;
    await open();
    expect(tileIds()).toEqual(["birthday", "both"]);
    instead = (read) => (read === "GET /records" ? hang() : null);
    await scrollToEnd();
    await scrollToEnd();
    expect(tileIds()).toEqual(["birthday", "both"]);
    await pass(11);
    expect(tileIds()).toEqual(["birthday", "both", "mine"]);
    expect(status()).toEqual([CANNOT]);
  });

  it("leave the page with an open one of them when the view ends (PHOTOS-SHARE-124)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    inTimeline();
    await open(`/apps/photos/photo/older?view=${VIEW}`);
    expect(screen.getByTestId("photo-viewer").getAttribute("data-record-id")).toBe("older");
    received = [];
    await pass(31);
    expect(screen.queryByTestId("photo-viewer")).toBeNull();
    expect(tileIds()).toEqual(["both", "mine"]);
    expect(status()).toEqual([`Your view of ${OWNER} has ended.`]);
    expect(window.location.pathname + window.location.search).toBe("/apps/photos");
  });

  it("leave at once when the member ends the view in Settings", async () => {
    inTimeline();
    await open();
    await click(button("Settings"));
    await click(button(`End: ${OWNER}`));
    expect(tileIds()).toEqual(["both", "mine"]);
    expect(marked()).toEqual([]);
    expect(screen.queryByRole("combobox", { name: SETTING })).toBeNull();
  });

  it("are checked for changes after the own ones, and a failure there stops no own check", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    inTimeline();
    await open();
    sent.length = 0;
    theirs.addPhoto("new", "2026-11-09T10:00:00.000Z", { updatedAt: "2026-12-20T10:00:00.000Z" });
    await pass(31);
    expect(sent.filter((r) => r.endsWith("/changes"))).toEqual([
      "POST /api/photos/library/changes",
      `POST /api/library-views/${VIEW}/library/changes`,
    ]);
    expect(tileIds()[0]).toBe("new");
    instead = hang;
    own.addPhoto("fresh", "2026-11-10T10:00:00.000Z", { updatedAt: "2026-12-20T11:00:00.000Z" });
    await pass(31);
    own.addPhoto("fresher", "2026-11-11T10:00:00.000Z", { updatedAt: "2026-12-20T12:00:00.000Z" });
    await pass(41);
    expect(tileIds().slice(0, 3)).toEqual(["fresher", "fresh", "new"]);
  });

  it("have their albums below the own ones, under the address, and stay out of the own albums (PHOTOS-SHARE-125)", async () => {
    inTimeline();
    own.addAlbum("d".repeat(32), "Garden");
    await open();
    await click(button("Albums"));
    const names = () => screen.getAllByRole("button", { name: /^Open album/ }).map((el) => el.getAttribute("aria-label"));
    expect(names()).toEqual(["Open album Garden", "Open album Beach"]);
    const section = screen.getByRole("region", { name: `Albums of ${OWNER}` });
    expect(within(section).getByRole("heading", { name: OWNER })).toBeTruthy();
    await click(within(section).getByRole("button", { name: "Open album Beach" }));
    expect(tileIds()).toEqual(["birthday", "both"]);
    expect(screen.queryByRole("button", { name: /Rename|Delete album|Public link|New album/ })).toBeNull();
    // In their album, a photo that both hold is theirs.
    await click(tile("both"));
    const viewer = screen.getByTestId("photo-viewer");
    expect(within(viewer).getAllByRole("button").map((el) => el.textContent)).toEqual(["Info", "×", "×"]);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await settle();
    expect(screen.getByTestId("photo-viewer").getAttribute("data-record-id")).toBe("birthday");
    fireEvent.keyDown(window, { key: "Escape" });
    await settle();
    await click(button("← Albums"));
    expect(names()).toEqual(["Open album Garden", "Open album Beach"]);

    // The picker lists the own albums alone.
    await click(button("Photos"));
    fireEvent.pointerEnter(tile("mine"), { pointerType: "mouse" });
    await click(within(tile("mine")).getByRole("checkbox"));
    await click(button("Add to album…"));
    const picker = screen.getByRole("dialog").textContent!;
    expect(picker).toContain("Garden");
    expect(picker).not.toContain("Beach");
  });
});

describe("the load at the start", () => {
  it("adds one question for the list of views, and nothing later, for a member without a view", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    received = [];
    await open();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(65_000);
    });
    await settle();
    expect(sent.filter((r) => r.endsWith("/library/changes"))).toHaveLength(2);
    expect(sent.filter((r) => r.includes("library-views"))).toEqual(["GET /api/library-views"]);
  });

  it.each(["separate", "timeline"])("has at most three requests for data under way, and makes no size before the photos and albums are here (%s)", async (othersPhotos) => {
    localStorage.setItem("starkeep:photos:listLayout", JSON.stringify({ othersPhotos }));
    withoutSizes = new Set(["mine"]);
    let underWay = 0;
    let most = 0;
    const page = browser();
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const data = /\/api\/(photos|albums|public-links|library-views)/.test(input);
      if (data) most = Math.max(most, ++underWay);
      try {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return await page(input, init);
      } finally {
        if (data) underWay -= 1;
      }
    });
    await open();
    await settle(10);
    expect(most).toBe(3);
    const at = (request: string) => sent.indexOf(request);
    expect(at("GET /api/library-views")).toBeGreaterThan(at("GET /api/albums"));
    expect(at("POST /api/resize")).toBeGreaterThan(at("GET /api/albums"));
    expect(sent).toContain("GET /api/public-links");
    const theirList = at(`GET /api/library-views/${VIEW}/library`);
    if (othersPhotos === "separate") return expect(theirList).toBe(-1);
    expect(theirList).toBeGreaterThan(at("GET /api/library-views"));
    expect(at("POST /api/resize")).toBeGreaterThan(theirList);
  });
});
