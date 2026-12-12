// @vitest-environment jsdom
/**
 * Renaming an album, choosing its cover and deleting it in web Photos, with
 * the whole page rendered over Photos' real routes and a real database
 * (`photos-tables.ts`).
 *
 * The page runs as on a computer. A busy cloud shows as the data server's 503,
 * which the routes meet on the same path in cloud Photos.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, renderHook, screen } from "@testing-library/react";
import { useAlbums } from "../src/lib/use-albums";
import * as captionRoutes from "../src/routes/photos/captions";
import * as photoRoutes from "../src/routes/photos/by-id";
import { announceChange, FakeEventSource, FakePlane, MEASURED, OnScreenObserver, openPhotos, settle, tileIds } from "./album-fake-plane";
import { PhotosTables } from "./photos-tables";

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

let plane: FakePlane;
/** The data server's requests that the busy cloud turns away, as `METHOD path`. */
let busy: RegExp | null;

beforeEach(() => {
  plane = new FakePlane();
  busy = null;
  window.history.replaceState(null, "", "/");
  signedFetch.mockReset();
  signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) =>
    busy?.test(`${init?.method ?? "GET"} ${path}`)
      ? Response.json({ message: "Service Unavailable" }, { status: 503 })
      : plane.signed(path, init),
  );
  vi.stubGlobal("fetch", vi.fn(plane.browserFetch({ runtimeConfig: {} })));
  vi.stubGlobal("IntersectionObserver", OnScreenObserver);
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("confirm", () => true);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(MEASURED);
  for (const level of ["log", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(element);
  });
  await settle();
}

const press = (name: string) => click(screen.getByRole("button", { name }));
const card = (title: string) => screen.queryByRole("button", { name: `Open album ${title}` });
const heading = () => screen.getByRole("heading", { level: 1 }).textContent;
const members = () => [...plane.records.values()].filter((r) => r.albums.has(BEACH)).map((r) => r.id);

/** What Photos says in its alerts, once it says something. */
async function said(): Promise<string> {
  await vi.waitFor(() => expect(screen.queryAllByRole("alert")).not.toEqual([]), { timeout: 8_000 });
  return screen.getAllByRole("alert").map((el) => el.textContent).join("\n");
}

/** "Beach" holds three photos, and the member has it open. */
async function openBeach(): Promise<void> {
  plane.addAlbum(BEACH, "Beach");
  for (const id of ["one", "two", "sunset"]) plane.addRecord(id, [BEACH]);
  await openPhotos();
  await press("Albums");
  await press("Open album Beach");
}

async function renameTo(title: string): Promise<void> {
  await press("Rename");
  await act(async () => {
    fireEvent.change(screen.getByRole("textbox", { name: "Album name" }), { target: { value: title } });
  });
  await press("Save");
}

async function toggle(id: string): Promise<void> {
  const tile = document.querySelector(`[data-record-id="${id}"]`) as HTMLElement;
  await act(async () => {
    fireEvent.pointerEnter(tile, { pointerType: "mouse" });
  });
  await click(screen.getByRole("checkbox", { name: `Select ${id}.jpg` }));
}

async function setCoverTo(id: string): Promise<void> {
  await toggle(id);
  await press("Set as cover");
}

describe("changing an album", () => {
  it("shows the new name in the album and on the Albums tab, also after a reload (PHOTOS-SHARE-006)", async () => {
    await openBeach();
    await renameTo("Beach 2026");
    expect(heading()).toMatch(/^Beach 2026/);
    cleanup();
    await openPhotos();
    await press("Albums");
    expect(card("Beach 2026")).not.toBeNull();
    expect(card("Beach")).toBeNull();
  });

  it("keeps the album's link and its address after a rename (PHOTOS-SHARE-040)", async () => {
    const link = plane.addAlbumLink(BEACH, "Beach");
    const address = link.linkToken;
    await openBeach();
    await renameTo("Beach 2026");
    expect(plane.albums.get(BEACH)!.title).toBe("Beach 2026");
    expect(plane.linkTo(BEACH)!.linkToken).toBe(address);
    expect(members()).toEqual(["one", "two", "sunset"]);
  });

  it("shows the chosen cover on the album's card, also after a reload (PHOTOS-SHARE-011)", async () => {
    await openBeach();
    await setCoverTo("one");
    for (const reload of [false, true]) {
      if (reload) {
        cleanup();
        await openPhotos();
      }
      await press("Albums");
      expect(card("Beach")!.querySelector("[data-record-id]")!.getAttribute("data-record-id")).toBe("one");
    }
  });

  it("keeps the old name and says so in one sentence when a rename fails (PHOTOS-SHARE-090)", async () => {
    await openBeach();
    busy = /^(POST|PATCH) \/app-data\/db\/albums/;
    await renameTo("Beach 2026");
    expect(await said()).toBe("The album couldn't be renamed.");
    expect((screen.getByRole("textbox", { name: "Album name" }) as HTMLInputElement).value).toBe("Beach 2026");
    expect(plane.albums.get(BEACH)!.title).toBe("Beach");
  });

  it("keeps the old cover and says so in one sentence when the choice fails (PHOTOS-SHARE-091)", async () => {
    await openBeach();
    busy = /^(POST|PATCH) \/app-data\/db\/albums/;
    await setCoverTo("one");
    expect(await said()).toBe("The cover couldn't be set.");
    expect(plane.albums.get(BEACH)!.coverRecordId).toBeNull();
    await press("Clear");
    expect(screen.queryAllByRole("alert")).toEqual([]);
  });

  it("still says so when the member presses Escape while the choice is on its way", async () => {
    await openBeach();
    busy = /^PATCH \/app-data\/db\/albums/;
    await setCoverTo("one");
    expect(screen.queryAllByRole("alert")).toEqual([]);
    fireEvent.keyDown(window, { key: "Escape" });
    await settle(60);
    expect(screen.queryAllByRole("alert").map((el) => el.textContent)).toEqual(["The cover couldn't be set."]);
    fireEvent.keyDown(window, { key: "Escape" });
    await settle();
    expect(screen.queryByRole("toolbar", { name: "Selection" })).toBeNull();
  }, 20_000);

  it("keeps a failure out of the next selection", async () => {
    await openBeach();
    busy = /^PATCH \/app-data\/db\/albums/;
    await setCoverTo("one");
    await toggle("one");
    // The failure arrives while nothing is selected.
    await settle(60);
    await toggle("two");
    expect(screen.getByRole("toolbar", { name: "Selection" }).textContent).toContain("1 selected");
    expect(screen.queryAllByRole("alert")).toEqual([]);
  }, 20_000);

  it("still says so when the member takes the last photo out of the selection while the choice is on its way", async () => {
    await openBeach();
    busy = /^PATCH \/app-data\/db\/albums/;
    for (const leave of [() => press("Clear"), () => act(async () => void fireEvent.keyDown(window, { key: "Escape" }))]) {
      await setCoverTo("one");
      await toggle("one");
      expect(await said()).toBe("The cover couldn't be set.");
      expect((screen.getByRole("button", { name: "Remove from album" }) as HTMLButtonElement).disabled).toBe(true);
      await leave();
      expect(screen.queryByRole("toolbar", { name: "Selection" })).toBeNull();
    }
  }, 20_000);

  it("never claims a rename of an album whose row is not there", async () => {
    await openBeach();
    await plane.tables.respond(new URL("http://data.test/app-data/db/albums"), "DELETE", { where: { album_id: BEACH } });
    await renameTo("Beach 2026");
    expect(await said()).toBe("The album couldn't be renamed.");
    expect(plane.albums.get(BEACH)!.title).toBe("Beach");
  });

  it("survives one moment of a busy cloud without a message", async () => {
    await openBeach();
    let turnedAway = 0;
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) =>
      init?.method === "PATCH" && turnedAway++ === 0
        ? Response.json({ message: "Service Unavailable" }, { status: 503 })
        : plane.signed(path, init),
    );
    await renameTo("Beach 2026");
    await vi.waitFor(() => expect(heading()).toMatch(/^Beach 2026/));
    expect(screen.queryAllByRole("alert")).toEqual([]);
  });
});

describe("deleting an album", () => {
  it("takes the album off the Albums tab and keeps its photos in the library (PHOTOS-SHARE-019)", async () => {
    const asked: string[] = [];
    vi.stubGlobal("confirm", (question: string) => asked.push(question) > 0);
    await openBeach();
    await press("Delete album");
    expect(asked).toEqual(['Delete the album "Beach"? The photos stay in your library.']);
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "New album" })).toBeTruthy());
    expect(card("Beach")).toBeNull();
    expect(members()).toEqual([]);
    await press("Photos");
    expect(tileIds().sort()).toEqual(["one", "sunset", "two"]);
  });

  it("warns that the link stops, and stops it (PHOTOS-SHARE-020)", async () => {
    const asked: string[] = [];
    vi.stubGlobal("confirm", (question: string) => asked.push(question) > 0);
    const link = plane.addAlbumLink(BEACH, "Beach");
    await openBeach();
    await press("Delete album");
    expect(asked).toEqual([
      'Delete the album "Beach"? The photos stay in your library. Its public link stops working too.',
    ]);
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "New album" })).toBeTruthy());
    expect(card("Beach")).toBeNull();
    expect(plane.stopped).toEqual([link.id]);
  });

  it("keeps the album with its photos when the album cannot be marked deleted, and finishes on the next press (PHOTOS-SHARE-092)", async () => {
    plane.addAlbumLink(BEACH, "Beach");
    await openBeach();
    busy = /^(POST|PATCH) \/app-data\/db\/albums/;
    await press("Delete album");
    expect(await said()).toBe("The album couldn't be deleted.");
    expect(plane.linkTo(BEACH)).toBeUndefined();
    expect(heading()).toBe("Beach3 photos");
    expect(members()).toEqual(["one", "two", "sunset"]);

    busy = null;
    await press("Delete album");
    await vi.waitFor(() => expect(card("Beach")).toBeNull());
    expect(plane.albums.get(BEACH)!.deleted).toBe(true);
    expect(plane.albums.size).toBe(1);
    expect(members()).toEqual([]);
  }, 20_000);

  /** The album is gone for the member, with no message and no way to share it. */
  async function expectGone(): Promise<void> {
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "New album" })).toBeTruthy(), { timeout: 8_000 });
    expect(card("Beach")).toBeNull();
    expect(screen.queryByRole("button", { name: "Public link…" })).toBeNull();
    expect(screen.queryAllByRole("alert")).toEqual([]);
    expect(plane.albums.get(BEACH)!.deleted).toBe(true);
    expect(plane.linkTo(BEACH)).toBeUndefined();
  }

  it("takes the album away when its photos could not leave it (PHOTOS-SHARE-093)", async () => {
    plane.addAlbumLink(BEACH, "Beach");
    await openBeach();
    busy = /^POST \/data\/labels\/retract/;
    await press("Delete album");
    await expectGone();
    await press("Photos");
    expect(tileIds().sort()).toEqual(["one", "sunset", "two"]);
  }, 20_000);

  it("takes the album away when its photos cannot be listed", async () => {
    await openBeach();
    busy = /^GET \/data\/records\?.*labelValue/;
    await press("Delete album");
    await expectGone();
  }, 20_000);

  it("takes the album away when the answer to the deletion gets lost", async () => {
    await openBeach();
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const res = await answer(input, init);
      if (init?.method === "DELETE" && input.includes("/api/albums/")) throw new TypeError("Failed to fetch");
      return res;
    });
    await press("Delete album");
    await expectGone();
  }, 20_000);

  it("says that the deletion failed when the page cannot read the albums after it", async () => {
    await openBeach();
    busy = /^PATCH \/app-data\/db\/albums/;
    const answer = globalThis.fetch;
    // The answer breaks off midway.
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) =>
      input.endsWith("/api/albums") ? new Response('{"albums":[') : answer(input, init),
    );
    await press("Delete album");
    expect(await said()).toBe("The album couldn't be deleted.");
    expect(heading()).toBe("Beach3 photos");
  }, 20_000);

  it("makes no link for a member who presses Create link while the album goes", async () => {
    await openBeach();
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (init?.method === "DELETE" && input.includes("/api/albums/")) await gate;
      return answer(input, init);
    });
    await press("Delete album");
    await press("Public link…");
    await press("Create link");
    release();
    await settle();
    await expectGone();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("warns of no link once the album is gone, when the member presses Replace link while it goes", async () => {
    plane.addAlbumLink(BEACH, "Beach");
    await openBeach();
    const alerts: string[] = [];
    vi.stubGlobal("alert", (text: string) => alerts.push(text));
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (init?.method === "DELETE" && input.includes("/api/public-links/")) await gate;
      // The page gets time to drop the album first.
      if (init?.method === "PATCH") await new Promise((resolve) => setTimeout(resolve, 100));
      return answer(input, init);
    });
    await press("Public link…");
    await press("Delete album");
    await press("Replace link");
    release();
    await settle(20);
    await expectGone();
    expect(alerts).toEqual([]);
  });

  describe("that stopped halfway", () => {
    /** The browser's requests to take photos out of an album, with the tiles on screen at that moment. */
    let freed: Array<{ path: string; tiles: number }>;

    beforeEach(() => {
      freed = [];
      const answer = globalThis.fetch;
      vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
        if (input.includes("/members")) freed.push({ path: input, tiles: tileIds().length });
        return answer(input, init);
      });
    });

    it("frees the photos on the next load, after showing them (PHOTOS-SHARE-097)", async () => {
      await openBeach();
      busy = /^POST \/data\/labels\/retract/;
      await press("Delete album");
      await expectGone();
      expect(members()).toEqual(["one", "two", "sunset"]);

      cleanup();
      busy = null;
      await openPhotos();
      await vi.waitFor(() => expect(members()).toEqual([]));
      expect(freed).toEqual([{ path: `/api/albums/${BEACH}/members`, tiles: 3 }]);
      expect(tileIds().sort()).toEqual(["one", "sunset", "two"]);
      await press("Albums");
      expect(card("Beach")).toBeNull();
    }, 20_000);

    it("tries once for each load, and says nothing when that fails", async () => {
      plane.addAlbum(BEACH, "Beach");
      plane.tables.put("albums", { ...plane.tables.rows("albums")[0]!, deleted: true });
      plane.addRecord("one", [BEACH]);
      busy = /^POST \/data\/labels\/retract/;
      await openPhotos();
      await settle(50);
      await announceChange();
      await settle();
      expect(freed).toHaveLength(1);
      expect(screen.queryAllByRole("alert")).toEqual([]);
      expect(tileIds()).toEqual(["one"]);
    }, 20_000);

    it("leaves every album alone whose row does not say deleted, and asks nothing when no photo is left", async () => {
      const [TRIP, UNSYNCED] = ["c".repeat(32), "d".repeat(32)];
      plane.addAlbum(BEACH, "Beach");
      plane.tables.put("albums", { ...plane.tables.rows("albums")[0]!, deleted: true });
      plane.addAlbum(TRIP, "Trip");
      // The label of an album whose row has not reached this computer yet.
      plane.addRecord("one", [TRIP, UNSYNCED]);
      await openPhotos();
      await settle();
      expect(freed).toEqual([]);
      expect([...plane.records.get("one")!.albums]).toEqual([TRIP, UNSYNCED]);
    });

    it("leaves the photos in an album that came back while the page still waited for the library (PHOTOS-SHARE-098)", async () => {
      plane.addAlbum(BEACH, "Beach");
      const row = plane.tables.rows("albums")[0]!;
      plane.tables.put("albums", { ...row, deleted: true });
      busy = /^GET \/data\/records/;
      await openPhotos();
      await settle(50);
      expect(tileIds()).toEqual([]);

      // A computer that was offline syncs its later rename and a photo it added.
      plane.tables.put("albums", { ...row, title: "Beach 2026" });
      plane.addRecord("one", [BEACH]);
      busy = null;
      await announceChange();
      await vi.waitFor(() => expect(tileIds()).toEqual(["one"]));
      await settle();
      expect(members()).toEqual(["one"]);
      expect(freed).toEqual([]);
    }, 20_000);

    it("frees the photos of several albums one request at a time, and stops when the cloud is busy", async () => {
      const ids = ["1", "2", "3", "4"].map((digit) => digit.repeat(32));
      for (const id of ids) {
        plane.addAlbum(id, id);
        plane.tables.put("albums", { ...plane.tables.rows("albums").find((r) => r.album_id === id)!, deleted: true });
      }
      plane.addRecord("one", ids);
      let running = 0;
      let most = 0;
      const answer = globalThis.fetch;
      vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
        if (!input.includes("/members")) return answer(input, init);
        most = Math.max(most, ++running);
        await new Promise((resolve) => setTimeout(resolve, 20));
        return answer(input, init).finally(() => running--);
      });
      busy = /^POST \/data\/labels\/retract/;
      await openPhotos();
      await settle(60);
      expect(freed).toHaveLength(1);

      cleanup();
      busy = null;
      await openPhotos();
      await vi.waitFor(() => expect(plane.records.get("one")!.albums.size).toBe(0), { timeout: 5_000 });
      expect(most).toBe(1);
    }, 20_000);
  });
});

describe("two devices that change one album", () => {
  async function page() {
    const { result } = renderHook(() => useAlbums(() => undefined, () => undefined));
    await settle();
    return result.current;
  }

  it("keep the new name and the new cover (PHOTOS-SHARE-094)", async () => {
    plane.addAlbum(BEACH, "Beach");
    const [laptop, tablet] = [await page(), await page()];
    await act(() => laptop.setCover(laptop.albums[0]!, "sunset"));
    await act(() => tablet.rename(tablet.albums[0]!, "Beach 2026"));
    expect(plane.albums.get(BEACH)).toEqual({ title: "Beach 2026", coverRecordId: "sunset", deleted: false });
  });

  it("never bring back an album that one of them deleted (PHOTOS-SHARE-095)", async () => {
    plane.addAlbum(BEACH, "Beach");
    const [laptop, tablet] = [await page(), await page()];
    await act(() => laptop.remove(laptop.albums[0]!));
    await act(() => tablet.rename(tablet.albums[0]!, "Beach 2026"));
    expect(plane.albums.get(BEACH)!.deleted).toBe(true);
  });

  it("both show the later change's album once a computer that was offline syncs (PHOTOS-SHARE-096)", async () => {
    const cloud = new PhotosTables("cloud");
    plane.addAlbum(BEACH, "Beach");
    await plane.tables.syncTo(cloud, "albums");
    const computer = await page();
    await act(() => computer.rename(computer.albums[0]!, "Beach 2026"));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await cloud.respond(new URL("http://cloud.test/app-data/db/albums"), "PATCH", {
      where: { album_id: BEACH },
      patch: { cover_record_id: "sunset" },
    });

    await plane.tables.syncTo(cloud, "albums");
    await cloud.syncTo(plane.tables, "albums");
    for (const tables of [cloud, plane.tables]) {
      expect(tables.rows("albums")).toEqual([
        expect.objectContaining({ title: "Beach", cover_record_id: "sunset", created_at_ms: 1, deleted: 0 }),
      ]);
    }
  });

  it("get a rename made on the other one, with the rest of the album", async () => {
    const cloud = new PhotosTables("cloud");
    plane.addAlbum(BEACH, "Beach");
    const computer = await page();
    await act(() => computer.setCover(computer.albums[0]!, "sunset"));
    await act(() => computer.rename(computer.albums[0]!, "Beach 2026"));
    await plane.tables.syncTo(cloud, "albums");
    expect(cloud.rows("albums")).toEqual([
      expect.objectContaining({ title: "Beach 2026", cover_record_id: "sunset", created_at_ms: 1, deleted: 0 }),
    ]);
  });
});

/**
 * The other rows that Photos writes in part. Every column of `image_enriched`
 * but its key may be empty, so the database takes a partial row there.
 */
describe("a photo's caption, title and date", () => {
  const request = (method: string, body?: unknown) =>
    new Request("http://photos.test/", { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  const row = () => plane.tables.rows("image_enriched")[0];

  it("are saved one at a time, on a photo without a row and on one with a row", async () => {
    plane.addRecord("r1");
    expect((await captionRoutes.PUT(request("PUT", { caption: "First light" }), "r1")).status).toBe(200);
    expect(row()).toMatchObject({ record_id: "r1", caption: "First light", title: null });
    await photoRoutes.PATCH(request("PATCH", { title: "Dawn" }), "r1");
    await photoRoutes.PATCH(request("PATCH", { dateTakenOverride: "2026-01-02" }), "r1");
    expect(row()).toMatchObject({ caption: "First light", title: "Dawn", date_taken_override: "2026-01-02" });
    expect((await captionRoutes.DELETE(request("DELETE"), "r1")).status).toBe(200);
    expect(row()).toMatchObject({ caption: null, title: "Dawn", date_taken_override: "2026-01-02" });
  });
});
