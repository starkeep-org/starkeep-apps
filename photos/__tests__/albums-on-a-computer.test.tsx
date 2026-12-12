// @vitest-environment jsdom
/**
 * Albums and the public-link dialog in Photos on a computer, with the whole
 * page rendered over Photos' real album, link and library routes and a fake
 * data plane (`album-fake-plane.tsx`).
 *
 * The runtime config is the local page's `{}`, so the page listens on the
 * local data server's event stream. Every scenario here is `@local`, or
 * `@local @cloud` with nothing in it that differs in the cloud.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, renderHook, screen, within } from "@testing-library/react";
import { useAlbums } from "../src/lib/use-albums";
import {
  announceChange,
  FakeEventSource,
  FakePlane,
  MEASURED,
  OnScreenObserver,
  openPhotos,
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
const EXTRA = "e".repeat(32);

let plane: FakePlane;

beforeEach(() => {
  plane = new FakePlane();
  streams.length = 0;
  window.history.replaceState(null, "", "/");
  signedFetch.mockReset();
  signedFetch.mockImplementation((_creds: unknown, path: string, init?: RequestInit) => plane.signed(path, init));
  vi.stubGlobal("fetch", vi.fn(plane.browserFetch({ runtimeConfig: {} })));
  vi.stubGlobal("IntersectionObserver", OnScreenObserver);
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("confirm", () => true);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(MEASURED);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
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

async function goToAlbums(): Promise<void> {
  await click(screen.getByRole("button", { name: "Albums" }));
}

async function openAlbum(title: string): Promise<void> {
  await goToAlbums();
  await click(screen.getByRole("button", { name: `Open album ${title}` }));
}

async function openLinkDialog(title: string): Promise<HTMLElement> {
  await openPhotos();
  await openAlbum(title);
  await click(screen.getByRole("button", { name: "Public link…" }));
  return screen.getByRole("dialog");
}

/** Select a photo in the grid with its checkbox, which shows while the mouse is over the tile. */
async function select(id: string, fileName: string): Promise<void> {
  const tile = document.querySelector(`[data-record-id="${id}"]`) as HTMLElement;
  await act(async () => {
    fireEvent.pointerEnter(tile, { pointerType: "mouse" });
  });
  await click(screen.getByRole("checkbox", { name: `Select ${fileName}` }));
}

/**
 * Paste `text` into a field. A browser cuts pasted text at the field's
 * `maxlength`; jsdom leaves that to the page, so this does it.
 */
function paste(field: HTMLInputElement, text: string): void {
  const limit = field.maxLength >= 0 ? field.maxLength : Infinity;
  fireEvent.change(field, { target: { value: text.slice(0, limit) } });
}

/** Everything Photos says in an alert, a status line or a dialog. */
function messages(): string {
  return [...document.querySelectorAll('[role="alert"], [role="status"], [role="dialog"]')]
    .map((el) => el.textContent ?? "")
    .join("\n");
}

describe("making and naming albums", () => {
  // Expected to fail until STA-261 is fixed: the "New album" field keeps all
  // 201 characters, and "Create" stays disabled with no explanation.
  it.fails("cuts a pasted album name of 201 characters to 200 and saves the album under it (PHOTOS-SHARE-005)", async () => {
    await openPhotos();
    await goToAlbums();
    await click(screen.getByRole("button", { name: "New album" }));
    const field = screen.getByRole("textbox") as HTMLInputElement;
    const name = "a".repeat(201);
    await act(async () => paste(field, name));
    expect(field.value).toHaveLength(200);
    // Under jsdom a click on a disabled button still reaches React, so the
    // enabled state is asserted rather than left to the click.
    const create = screen.getByRole("button", { name: "Create" }) as HTMLButtonElement;
    expect(create.disabled).toBe(false);
    await click(create);
    expect([...plane.albums.values()].map((row) => row.title)).toEqual([name.slice(0, 200)]);
  });
});

describe("adding photos to albums", () => {
  // The data server's answer to a repeated add carries no labels. The refresh
  // after the add brings the photo back with its labels, because the add also
  // writes the photo's metadata.
  it("keeps a photo in its album after the member adds the same file again (PHOTOS-SHARE-015)", async () => {
    plane.addAlbum(BEACH, "Beach");
    const beach = plane.addRecord("beach", [BEACH]);
    const { container } = await openPhotos();
    await goToAlbums();
    const card = () => screen.getByRole("button", { name: "Open album Beach" });
    expect(card().textContent).toContain("1 photo");

    const chooser = container.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(chooser, { target: { files: [new File([beach.bytes], "beach.jpg", { type: "image/jpeg" })] } });
    });
    await settle();

    expect(plane.repeatedAdds).toEqual(["beach"]);
    expect(card().textContent).toContain("1 photo");
    await click(card());
    expect(tileIds()).toEqual(["beach"]);
  });

  // Expected to fail until STA-264 is fixed: the platform refuses the whole
  // write, so neither photo joins, and the dialog says only that the album
  // couldn't be changed.
  it.fails("adds the photos that have room and says which photo is already in 32 albums (PHOTOS-SHARE-016)", async () => {
    const full = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(32, "0"));
    full.forEach((id, i) => plane.addAlbum(id, `Album ${i}`));
    plane.addAlbum(EXTRA, "Extra", 2);
    plane.addRecord("beach", full);
    plane.addRecord("dune");
    await openPhotos();
    await select("beach", "beach.jpg");
    await select("dune", "dune.jpg");
    await click(screen.getByRole("button", { name: "Add to album…" }));
    await click(within(screen.getByRole("dialog")).getByRole("button", { name: "Extra" }));

    const said = messages();
    expect(said).toContain("beach.jpg");
    expect(said).toMatch(/32 albums/);
    expect(plane.records.get("dune")!.albums.has(EXTRA)).toBe(true);
    expect(plane.records.get("beach")!.albums.has(EXTRA)).toBe(false);
    await act(async () => {
      fireEvent.keyDown(document.body, { key: "Escape" });
    });
    await openAlbum("Extra");
    expect(tileIds()).toEqual(["dune"]);
  });
});

describe("deleting an album", () => {
  // Expected to fail until STA-266 is fixed: with the cloud out of reach,
  // Photos deletes the album and never stops its link, which stays live.
  it.fails("stops the album's link once the computer reaches the cloud again (PHOTOS-SHARE-021)", async () => {
    plane.addAlbum(BEACH, "Beach");
    plane.addRecord("beach", [BEACH]);
    const link = plane.addAlbumLink(BEACH, "Beach");
    plane.cloud = "offline";
    await openPhotos();
    await openAlbum("Beach");
    await click(screen.getByRole("button", { name: "Delete album" }));
    await goToAlbums();
    expect(screen.queryByRole("button", { name: "Open album Beach" })).toBeNull();

    // The computer reconnects. The page hears about it, and the member also
    // opens Photos again later.
    plane.cloud = "online";
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await announceChange();
    await settle();
    cleanup();
    await openPhotos();
    await settle();

    expect(plane.stopped).toEqual([link.id]);
    expect(plane.linkTo(BEACH)).toBeUndefined();
  });

  async function deleteBeach(): Promise<void> {
    await openAlbum("Beach");
    await click(screen.getByRole("button", { name: "Delete album" }));
  }

  it("warns about a link made on another device since the page opened, and stops it (PHOTOS-SHARE-072)", async () => {
    const asked: string[] = [];
    vi.stubGlobal("confirm", (question: string) => asked.push(question) > 0);
    plane.addAlbum(BEACH, "Beach");
    await openPhotos();
    const link = plane.addAlbumLink(BEACH, "Beach");
    await deleteBeach();

    expect(plane.stopped).toEqual([link.id]);
    expect(asked).toEqual([
      'Delete the album "Beach"? The photos stay in your library. Its public link stops working too.',
    ]);
    expect(plane.albums.get(BEACH)!.deleted).toBe(true);
  });

  it("says nothing of a link that expired, which opens for nobody, and stops it (PHOTOS-SHARE-080)", async () => {
    const asked: string[] = [];
    vi.stubGlobal("confirm", (question: string) => asked.push(question) > 0);
    plane.addAlbum(BEACH, "Beach");
    const link = plane.addAlbumLink(BEACH, "Beach");
    link.expiresAtMs = Date.now() - 1_000;
    await openPhotos();
    await deleteBeach();

    expect(asked).toEqual(['Delete the album "Beach"? The photos stay in your library.']);
    expect(plane.stopped).toEqual([link.id]);
    expect(plane.albums.get(BEACH)!.deleted).toBe(true);
  });

  it("stops both links of an album that got two (PHOTOS-SHARE-073)", async () => {
    plane.addAlbum(BEACH, "Beach");
    const links = [plane.addAlbumLink(BEACH, "Beach"), plane.addAlbumLink(BEACH, "Beach")];
    await openPhotos();
    await deleteBeach();

    expect([...plane.stopped].sort()).toEqual(links.map((link) => link.id));
    expect(plane.albums.get(BEACH)!.deleted).toBe(true);
  });

  it("keeps the album while the cloud is too busy to say whether it has a link (PHOTOS-SHARE-074)", async () => {
    plane.addAlbum(BEACH, "Beach");
    plane.addAlbumLink(BEACH, "Beach");
    plane.cloud = "busy";
    await openPhotos();
    await deleteBeach();

    // Photos asks the busy cloud again before it gives up.
    await vi.waitFor(() => expect(messages()).toContain("The cloud isn't answering."), { timeout: 8_000 });
    expect(plane.albums.get(BEACH)!.deleted).toBe(false);
    await goToAlbums();
    expect(screen.getByRole("button", { name: "Open album Beach" })).toBeTruthy();
  }, 15_000);

  it("deletes an album on a computer that never joined a cloud", async () => {
    plane.addAlbum(BEACH, "Beach");
    plane.cloud = "never-joined";
    await openPhotos();
    await deleteBeach();
    expect(plane.albums.get(BEACH)!.deleted).toBe(true);
  });
});

describe("deleting an album while other requests are on their way", () => {
  /** Make the next `method` request to the links wait, before it reaches the cloud, until the test releases it. */
  function hold(method: string): () => void {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let held = false;
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      if (!held && path.startsWith("/data/public-shares") && (init?.method ?? "GET") === method) {
        held = true;
        await gate;
      }
      return plane.signed(path, init);
    });
    return release;
  }

  it("stops a link whose creation was still on its way (PHOTOS-SHARE-077)", async () => {
    plane.addAlbum(BEACH, "Beach");
    const dialog = await openLinkDialog("Beach");
    const release = hold("POST");
    await click(within(dialog).getByRole("button", { name: "Create link" }));
    await click(within(dialog).getByRole("button", { name: "Cancel" }));
    await click(screen.getByRole("button", { name: "Delete album" }));
    release();
    await settle();

    await vi.waitFor(() => expect(plane.albums.get(BEACH)!.deleted).toBe(true));
    expect(plane.linkTo(BEACH)).toBeUndefined();
  });

  it("stops a link that only its own read found, while another link changes", async () => {
    plane.addAlbum(BEACH, "Beach");
    plane.addAlbum(TRIP, "Trip");
    plane.addAlbumLink(TRIP, "Trip");
    const { result } = renderHook(() => useAlbums(() => undefined, () => undefined));
    await settle();
    const [beach, trip] = [BEACH, TRIP].map((id) => result.current.albums.find((a) => a.id === id)!);

    const stopTrip = hold("DELETE");
    const stopped = result.current.stopLink(result.current.linkOf(trip!.id)!);
    await settle();
    // Made on another device, after the page last read the links.
    plane.addAlbumLink(BEACH, "Beach");
    const readLinks = hold("GET");
    const removed = result.current.remove(beach!);
    stopTrip();
    await act(async () => void (await stopped));
    readLinks();
    await act(async () => void (await removed));

    expect(plane.albums.get(BEACH)!.deleted).toBe(true);
    expect(plane.linkTo(BEACH)).toBeUndefined();
  });

  it("keeps the album when the cloud does not answer in time (PHOTOS-SHARE-074)", async () => {
    plane.addAlbum(BEACH, "Beach");
    plane.addAlbumLink(BEACH, "Beach");
    const { result } = renderHook(() => useAlbums(() => undefined, () => undefined));
    await settle();
    const beach = result.current.albums.find((a) => a.id === BEACH)!;
    vi.useFakeTimers();
    try {
      // A request that never answers, and ends only when the page gives it up.
      vi.stubGlobal("fetch", (_input: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
        }),
      );
      const outcome = result.current.remove(beach).then(
        () => "deleted",
        (err: Error) => err.message,
      );
      await act(async () => vi.advanceTimersByTimeAsync(30_000));
      expect(await Promise.race([outcome, "still waiting"])).toBe("The cloud isn't answering.");
    } finally {
      vi.useRealTimers();
    }
    expect(plane.albums.get(BEACH)!.deleted).toBe(false);
  });

  it("keeps the album, and says what the cloud said, when the cloud refuses to list the links", async () => {
    plane.addAlbum(BEACH, "Beach");
    const { result } = renderHook(() => useAlbums(() => undefined, () => undefined));
    await settle();
    const refusal = "This account has no data library on this cloud";
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) =>
      path.startsWith("/data/public-shares") ? Response.json({ error: refusal }, { status: 403 }) : plane.signed(path, init),
    );
    const beach = result.current.albums.find((a) => a.id === BEACH)!;
    let said = "";
    await act(() => result.current.remove(beach).catch((err: Error) => void (said = err.message)));
    expect(said).toBe(refusal);
    expect(plane.albums.get(BEACH)!.deleted).toBe(false);
  }, 15_000);

  it("leaves another album open when a slow deletion ends", async () => {
    plane.addAlbum(BEACH, "Beach");
    plane.addAlbum(TRIP, "Trip");
    plane.addAlbumLink(BEACH, "Beach");
    await openPhotos();
    await openAlbum("Beach");
    const release = hold("DELETE");
    await click(screen.getByRole("button", { name: "Delete album" }));
    await openAlbum("Trip");
    release();
    await settle();

    await vi.waitFor(() => expect(plane.albums.get(BEACH)!.deleted).toBe(true));
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Trip/);
  });
});

describe("deleting an album on a computer that lost the cloud after Photos learned of its link", () => {
  const READ = (path: string, init?: RequestInit) =>
    path.startsWith("/data/public-shares") && (init?.method ?? "GET") === "GET";

  async function beachOnThePage() {
    plane.addAlbum(BEACH, "Beach");
    const { result } = renderHook(() => useAlbums(() => undefined, () => undefined));
    await settle();
    return { result, beach: result.current.albums.find((a) => a.id === BEACH)! };
  }

  async function expectKept({ result, beach }: Awaited<ReturnType<typeof beachOnThePage>>) {
    let asked: boolean | undefined;
    let outcome = "deleted";
    await act(async () => void (asked = await result.current.checkAlbumLink(BEACH)));
    await act(() => result.current.remove(beach).catch(() => void (outcome = "kept")));
    expect({ asked, outcome }).toEqual({ asked: true, outcome: "kept" });
    expect(plane.albums.get(BEACH)!.deleted).toBe(false);
  }

  it("keeps the album when the page made the link and could not read the links since", async () => {
    const page = await beachOnThePage();
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      const answer = await plane.signed(path, init);
      if (init?.method === "POST" && path === "/data/public-shares") plane.cloud = "offline";
      return answer;
    });
    await act(() => page.result.current.createLink(page.beach, { title: "Beach", lifetime: "30d" }));
    expect(plane.linkTo(BEACH)).toBeDefined();
    await expectKept(page);
  });

  it("keeps the album when the list with the link arrived after a newer read had failed", async () => {
    const page = await beachOnThePage();
    plane.addAlbumLink(BEACH, "Beach");
    let answer = () => {};
    const gate = new Promise<void>((resolve) => (answer = resolve));
    let held = false;
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      const given = await plane.signed(path, init);
      if (READ(path, init) && !held) {
        held = true;
        await gate;
      }
      return given;
    });
    const slow = page.result.current.reloadLinks();
    await settle();
    plane.cloud = "offline";
    await act(() => page.result.current.reloadLinks());
    answer();
    await act(() => slow);
    await expectKept(page);
  });
});

describe("an album that got two links", () => {
  it("has none once the member stops sharing, the one this page never showed included (PHOTOS-SHARE-071)", async () => {
    plane.addAlbum(BEACH, "Beach");
    plane.addAlbumLink(BEACH, "Beach");
    const dialog = await openLinkDialog("Beach");
    plane.addAlbumLink(BEACH, "Beach");
    await click(within(dialog).getByRole("button", { name: "Stop sharing" }));

    expect(plane.linkTo(BEACH)).toBeUndefined();
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Create link" })).toBeTruthy();
  });

  it("is left with one address after the member replaces the link (PHOTOS-SHARE-078)", async () => {
    plane.addAlbum(BEACH, "Beach");
    const tokens = [plane.addAlbumLink(BEACH, "Beach"), plane.addAlbumLink(BEACH, "Beach")].map((l) => l.linkToken);
    const dialog = await openLinkDialog("Beach");
    await click(within(dialog).getByRole("button", { name: "Replace link" }));

    expect(plane.shares).toHaveLength(1);
    expect(tokens).not.toContain(plane.shares[0]!.linkToken);
  });

  it("does not come from pressing Create link after another device made one", async () => {
    plane.addAlbum(BEACH, "Beach");
    const dialog = await openLinkDialog("Beach");
    const link = plane.addAlbumLink(BEACH, "Beach");
    await click(within(dialog).getByRole("button", { name: "Create link" }));
    expect(plane.shares).toEqual([link]);
  });
});

describe("a link change while the cloud turns away the read before it", () => {
  async function beachWithoutReads() {
    const { result } = renderHook(() => useAlbums(() => undefined, () => undefined));
    await settle();
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) =>
      path.startsWith("/data/public-shares") && (init?.method ?? "GET") === "GET"
        ? Response.json({ message: "Service Unavailable" }, { status: 503 })
        : plane.signed(path, init),
    );
    return { albums: result.current, beach: result.current.albums.find((a) => a.id === BEACH)! };
  }

  it("makes no second link beside one whose answer got lost (PHOTOS-SHARE-079)", async () => {
    plane.addAlbum(BEACH, "Beach");
    const { albums, beach } = await beachWithoutReads();
    // The first "Create link" made this one, and its answer never reached the page.
    const link = plane.addAlbumLink(BEACH, "Beach");
    await act(() => albums.createLink(beach, { title: "Beach", lifetime: "30d" }).catch(() => undefined));
    expect(plane.shares).toEqual([link]);
  }, 15_000);

  it("does not count as a stop that ended sharing", async () => {
    plane.addAlbum(BEACH, "Beach");
    plane.addAlbumLink(BEACH, "Beach");
    const { albums } = await beachWithoutReads();
    // Made on another device, and the page never read it.
    plane.addAlbumLink(BEACH, "Beach");
    let outcome = "stopped";
    await act(() => albums.stopLink(albums.linkOf(BEACH)!).catch(() => void (outcome = "failed")));
    expect(outcome).toBe("failed");
  }, 15_000);
});

describe("a link that the page has not seen yet", () => {
  /** The cloud makes the next link, and its answer gets lost. */
  function loseTheAnswer(): void {
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      const answer = await plane.signed(path, init);
      return init?.method === "POST" ? Response.json({ error: "cloud request failed: fetch failed" }, { status: 502 }) : answer;
    });
  }
  const shownAddress = () =>
    (within(screen.getByRole("dialog")).getByRole("textbox", { name: "Public link" }) as HTMLInputElement).value;

  it("shows in the dialog after the answer to its creation got lost (PHOTOS-SHARE-082)", async () => {
    plane.addAlbum(BEACH, "Beach");
    const dialog = await openLinkDialog("Beach");
    loseTheAnswer();
    await click(within(dialog).getByRole("button", { name: "Create link" }));

    expect(shownAddress()).toContain(plane.linkTo(BEACH)!.linkToken);
    expect(screen.queryByRole("button", { name: "Create link" })).toBeNull();
  });

  it("shows in the dialog after the list that follows its creation broke off", async () => {
    plane.addAlbum(BEACH, "Beach");
    const dialog = await openLinkDialog("Beach");
    const browse = globalThis.fetch;
    let cut = false;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const answer = await browse(input, init);
      if (cut || plane.linkTo(BEACH) === undefined || (init?.method ?? "GET") !== "GET" || !input.endsWith("/api/public-links")) {
        return answer;
      }
      cut = true;
      return new Response(new ReadableStream({ start: (body) => body.error(new TypeError("network error")) }));
    });
    await click(within(dialog).getByRole("button", { name: "Create link" }));
    expect(cut).toBe(true);

    // Photos reads the links again after a pause.
    await vi.waitFor(() => expect(shownAddress()).toContain(plane.linkTo(BEACH)!.linkToken), { timeout: 4_000 });
    expect(screen.queryByRole("alert")).toBeNull();
  }, 15_000);

  it("shows in the dialog when another device made it since the page opened (PHOTOS-SHARE-081)", async () => {
    plane.addAlbum(BEACH, "Beach");
    await openPhotos();
    const link = plane.addAlbumLink(BEACH, "Beach");
    await openAlbum("Beach");
    await click(screen.getByRole("button", { name: "Public link…" }));

    expect(shownAddress()).toContain(link.linkToken);
    expect(screen.queryByRole("button", { name: "Create link" })).toBeNull();
  });

  it("keeps the dialog from offering a new link until the cloud answered (PHOTOS-SHARE-081)", async () => {
    plane.addAlbum(BEACH, "Beach");
    await openPhotos();
    let answer = () => {};
    const gate = new Promise<void>((resolve) => (answer = resolve));
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      if (path.startsWith("/data/public-shares")) await gate;
      return plane.signed(path, init);
    });
    await openAlbum("Beach");
    await click(screen.getByRole("button", { name: "Public link…" }));
    expect(screen.queryByRole("button", { name: "Create link" })).toBeNull();

    answer();
    await settle();
    expect(screen.getByRole("button", { name: "Create link" })).toBeTruthy();
  });

  it("keeps the dialog from offering a new link while a newer read still runs (PHOTOS-SHARE-081)", async () => {
    plane.addAlbum(BEACH, "Beach");
    plane.addAlbum(TRIP, "Trip");
    plane.addAlbumLink(TRIP, "Trip");
    const trip = await openLinkDialog("Trip");
    // Each request to the links from here on waits until the test lets it go.
    const waiting: (() => void)[] = [];
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      if (path.startsWith("/data/public-shares")) await new Promise<void>((resolve) => waiting.push(resolve));
      return plane.signed(path, init);
    });
    const letGo = async () => {
      waiting.shift()!();
      await settle();
    };
    await click(within(trip).getByRole("button", { name: "Stop sharing" }));
    await letGo();
    await click(within(trip).getByRole("button", { name: "Done" }));
    // Made on another device, after the page last read the links.
    const link = plane.addAlbumLink(BEACH, "Beach");
    await openAlbum("Beach");
    await click(screen.getByRole("button", { name: "Public link…" }));
    // The stop of "Trip" ends, and its own read of the links overtakes the dialog's.
    await letGo();
    await letGo();
    expect(screen.queryByRole("button", { name: "Create link" })).toBeNull();

    await letGo();
    expect(shownAddress()).toContain(link.linkToken);
  });
});

describe("a stop that fails after the member closed the link dialog", () => {
  it("tells the member that sharing may still be on (PHOTOS-SHARE-075)", async () => {
    const told: string[] = [];
    vi.stubGlobal("alert", (message: string) => void told.push(message));
    plane.addAlbum(BEACH, "Beach");
    plane.addAlbumLink(BEACH, "Beach");
    const dialog = await openLinkDialog("Beach");
    plane.cloud = "offline";
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Stop sharing" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    });
    await settle();
    expect(told).toEqual(["Beach: Sharing may still be on."]);
  });

  it("never says for certain that a link was not created, because its answer got lost (PHOTOS-SHARE-076)", async () => {
    const told: string[] = [];
    vi.stubGlobal("alert", (message: string) => void told.push(message));
    plane.addAlbum(BEACH, "Beach");
    const dialog = await openLinkDialog("Beach");
    signedFetch.mockImplementation(async (_creds: unknown, path: string, init?: RequestInit) => {
      const answer = await plane.signed(path, init);
      return init?.method === "POST" ? Response.json({ error: "cloud request failed: fetch failed" }, { status: 502 }) : answer;
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Create link" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    });
    await settle();
    expect(plane.linkTo(BEACH)).toBeDefined();
    expect(told).toEqual(["Beach: The link may not have been created."]);

    await click(screen.getByRole("button", { name: "Public link…" }));
    const address = within(screen.getByRole("dialog")).getByRole("textbox", { name: "Public link" }) as HTMLInputElement;
    expect(address.value).toContain(plane.linkTo(BEACH)!.linkToken);
  });
});

describe("albums across devices and reloads", () => {
  // Expected to fail until STA-267 is fixed: membership is a label, and a
  // label change on another device moves no record's `updated_at`, so the
  // library delta the event stream triggers never carries it.
  it.fails("shows a photo added to the open album on another device without a reload (PHOTOS-SHARE-025)", async () => {
    plane.addAlbum(TRIP, "Trip");
    plane.addRecord("a", [TRIP]);
    plane.addRecord("sunset");
    await openPhotos();
    await openAlbum("Trip");
    expect(tileIds()).toEqual(["a"]);

    // The other device's change arrives through sync, and the local data
    // server announces it.
    plane.records.get("sunset")!.albums.add(TRIP);
    await announceChange();
    await settle();

    expect(tileIds().sort()).toEqual(["a", "sunset"]);
  });

  // Expected to fail until STA-268 is fixed: the open album lives in page
  // state, not in the address, so a reload returns to the library.
  it.fails("opens the same album again after the member reloads the page (PHOTOS-SHARE-026)", async () => {
    plane.addAlbum(TRIP, "Trip");
    plane.addRecord("a", [TRIP]);
    await openPhotos();
    await openAlbum("Trip");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Trip/);

    // A reload: the page starts again at the address it left in the browser.
    cleanup();
    await openPhotos();

    const headings = screen.queryAllByRole("heading").map((h) => h.textContent ?? "");
    expect(headings.join(" | ")).toMatch(/^Trip/);
    expect(tileIds()).toEqual(["a"]);
  });
});

describe("the public-link dialog", () => {
  // Expected to fail until STA-269 is fixed: the dialog of an existing link
  // offers no title field.
  it.fails("changes the title visitors see on an existing link and keeps its address (PHOTOS-SHARE-041)", async () => {
    plane.addAlbum(BEACH, "Beach");
    const link = plane.addAlbumLink(BEACH, "Beach");
    const token = link.linkToken;
    const dialog = await openLinkDialog("Beach");
    const address = (within(dialog).getByRole("textbox", { name: "Public link" }) as HTMLInputElement).value;

    const title = within(dialog).getByLabelText("Title visitors see") as HTMLInputElement;
    expect(title.value).toBe("Beach");
    await act(async () => {
      fireEvent.change(title, { target: { value: "Summer" } });
    });
    const save = within(dialog).getByRole("button", { name: /^save/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await click(save);

    expect(plane.linkTo(BEACH)?.title).toBe("Summer");
    expect(plane.linkTo(BEACH)?.linkToken).toBe(token);
    expect((within(screen.getByRole("dialog")).getByRole("textbox", { name: "Public link" }) as HTMLInputElement).value).toBe(
      address,
    );
  });

  // Expected to fail until STA-270 is fixed: the dialog shows the data
  // server's technical line and a "Try again" that can never succeed.
  it.fails("tells a member whose computer never joined a cloud that links need one, with no Try again (PHOTOS-SHARE-043)", async () => {
    plane.addAlbum(BEACH, "Beach");
    plane.cloud = "never-joined";
    const dialog = await openLinkDialog("Beach");
    const text = dialog.textContent ?? "";
    expect(text).toMatch(/Starkeep cloud/i);
    expect(text).toMatch(/not connected/i);
    expect(within(dialog).queryByRole("button", { name: "Try again" })).toBeNull();
  });

  // Expected to fail until STA-271 is fixed: the dialog tells the member to
  // reinstall Photos from admin-web, which only a cloud operator can do.
  it.fails("tells a member whose Photos may not publish links to ask whoever manages the deployment (PHOTOS-SHARE-044)", async () => {
    plane.addAlbum(BEACH, "Beach");
    plane.mayPublish = false;
    const dialog = await openLinkDialog("Beach");
    const text = dialog.textContent ?? "";
    expect(text).toMatch(/not (allowed|approved|permitted) to publish|may not publish|cannot publish/i);
    expect(text).toMatch(/\bask\b/i);
    expect(text).toMatch(/reinstall/i);
    expect(text).toMatch(/approve public links/i);
  });

  // Expected to fail until STA-272 is fixed: the dialog does not say that
  // photos added on this computer appear only after they sync.
  it.fails("says that photos added on this computer appear in the link after they sync (PHOTOS-SHARE-045)", async () => {
    plane.addAlbum(BEACH, "Beach");
    const dialog = await openLinkDialog("Beach");
    expect(dialog.textContent).toContain("Photos added on this computer appear in the link after they sync.");
  });

  // Expected to fail until STA-273 is fixed: the dialog says only "Anyone
  // with the link can see this album, including photos you add later."
  it.fails("says that visitors can save the photos they see (PHOTOS-SHARE-046)", async () => {
    plane.addAlbum(BEACH, "Beach");
    const dialog = await openLinkDialog("Beach");
    expect(dialog.textContent).toMatch(/\bsave\b/i);
  });
});
