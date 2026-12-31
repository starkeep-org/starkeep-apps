// @vitest-environment jsdom
/**
 * A visitor's page for a public album link, over a fake link server.
 *
 * The fake answers `/public-shares/<token>/items` page by page, as the cloud
 * data server does, and signs each display file's address for an hour. The
 * page itself runs unchanged: its grid, its "load more" sentinel and its
 * large view.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PublicAlbumPage } from "../src/public/PublicAlbumPage";
import type { PublicItem, PublicPage } from "../src/public/public-share-client";

const TOKEN = "T".repeat(22);
const HOUR = 60 * 60_000;

/**
 * Every observer the page makes. `scrollToEnd` tells them the sentinel is on
 * screen, as a browser does when the visitor reaches the end of the photos.
 */
let observers: Array<{ callback: IntersectionObserverCallback; observed: boolean }> = [];
let sentinelOnScreen = false;

class FakeIntersectionObserver {
  private readonly entry: { callback: IntersectionObserverCallback; observed: boolean };
  constructor(callback: IntersectionObserverCallback) {
    this.entry = { callback, observed: false };
    observers.push(this.entry);
  }
  observe(): void {
    this.entry.observed = true;
    // A browser reports the target's state as soon as it is observed.
    queueMicrotask(() => this.report());
  }
  disconnect(): void {
    this.entry.observed = false;
  }
  unobserve(): void {
    this.entry.observed = false;
  }
  report(): void {
    if (!this.entry.observed) return;
    this.entry.callback(
      [{ isIntersecting: sentinelOnScreen } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

function scrollToEnd(): void {
  sentinelOnScreen = true;
  for (const entry of observers.filter((o) => o.observed)) {
    entry.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
  }
}

/** A photo whose one display file is signed for an hour from `now`. */
function photo(id: string, now: number): PublicItem {
  return {
    id,
    category: "image",
    width: 1600,
    height: 1200,
    sizes: [{ longEdge: 2560, url: `https://cdn.test/${id}?expires=${now + HOUR}` }],
    playback: null,
  };
}

/**
 * The link server. `pages[n]` holds the ids of page n; page n's cursor is
 * `String(n)`. `failNext` makes that many requests fail as a dropped
 * connection does, and `busyNext` turns that many away as a busy cloud does.
 */
function linkServer(pages: string[][], options: { title?: string; pending?: number } = {}) {
  const server = { requests: 0, failNext: 0, busyNext: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      server.requests++;
      if (server.failNext > 0) {
        server.failNext--;
        throw new TypeError("Failed to fetch");
      }
      if (server.busyNext > 0) {
        server.busyNext--;
        return Response.json({ message: "Too Many Requests" }, { status: 429 });
      }
      const url = new URL(input, "https://photos.test");
      expect(url.pathname).toBe(`/public-shares/${TOKEN}/items`);
      const index = Number(url.searchParams.get("cursor") ?? "0");
      const page: PublicPage = {
        title: options.title ?? "Summer",
        source: "label",
        items: (pages[index] ?? []).map((id) => photo(id, Date.now())),
        pending: options.pending ?? 0,
        nextCursor: index + 1 < pages.length ? String(index + 1) : null,
        truncated: false,
      };
      return Response.json(page);
    }),
  );
  return server;
}

function ids(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}${i}`);
}

beforeEach(() => {
  observers = [];
  sentinelOnScreen = false;
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the next photos of an album when the connection drops", () => {
  // Expected to fail until STA-274 is fixed: the page keeps reading
  // "60+ items" and asks again only when the visitor scrolls away and back.
  it.fails(
    "loads the rest of the album without a reload once the connection works (PHOTOS-SHARE-051)",
    async () => {
      const server = linkServer([ids("a", 60), ids("b", 60), ids("c", 30)]);
      render(<PublicAlbumPage linkToken={TOKEN} />);
      expect(await screen.findByText("60+ items")).toBeDefined();

      // The connection drops for a moment as the next photos load, and the
      // visitor waits at the end of the shown photos.
      server.failNext = 1;
      act(() => scrollToEnd());

      await waitFor(
        () =>
          expect(
            screen.getByRole("heading", { name: "Summer" }).nextElementSibling?.textContent,
            `requests to the link server: ${server.requests}`,
          ).toBe("150 items"),
        { timeout: 5000 },
      );
      expect(screen.queryByText(/could not be loaded/i)).toBeNull();
    },
    10_000,
  );
});

describe("an album while the cloud turns requests away", () => {
  const header = () => screen.getByRole("heading", { name: "Summer" }).nextElementSibling?.textContent;
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("opens later and shows no error meanwhile (PHOTOS-SHARE-1121)", async () => {
    const server = linkServer([ids("a", 3)]);
    server.busyNext = 3;
    render(<PublicAlbumPage linkToken={TOKEN} />);
    await wait(0);
    expect(server.requests).toBe(1);
    expect(document.body.textContent).toBe("Loading…");
    await wait(16_000);
    expect(server.requests).toBe(4);
    expect(header()).toBe("3 items");
  });

  it("brings the next photos later, and asks once at a time (PHOTOS-SHARE-1121)", async () => {
    const server = linkServer([ids("a", 60), ids("b", 60)]);
    render(<PublicAlbumPage linkToken={TOKEN} />);
    await wait(0);
    expect(header()).toBe("60+ items");
    server.busyNext = 2;
    act(() => scrollToEnd());
    act(() => scrollToEnd());
    await wait(500);
    expect(server.requests).toBe(2);
    expect(header()).toBe("60+ items");
    await wait(6_000);
    expect(header()).toBe("120 items");
    expect(server.requests).toBe(4);
  });

  it("gives up after a few tries and says so", async () => {
    const server = linkServer([ids("a", 3)]);
    server.busyNext = Infinity;
    render(<PublicAlbumPage linkToken={TOKEN} />);
    await wait(60_000);
    expect(server.requests).toBe(4);
    expect(document.body.textContent).toBe("This album could not be loaded. Try again in a moment.");
  });
});

describe("an album page open for more than an hour", () => {
  beforeEach(() => {
    // jsdom measures every element zero wide, and the grid lays out no row
    // until it has a width.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      width: 1000,
      height: 800,
      top: 0,
      left: 0,
      right: 1000,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
  });

  /** The ids of the photos on screen whose display file has stopped loading. */
  function expiredImages(): string[] {
    return [...document.querySelectorAll("img")]
      .map((img) => new URL(img.getAttribute("src") ?? "", "https://cdn.test"))
      .filter((url) => Number(url.searchParams.get("expires")) <= Date.now())
      .map((url) => url.pathname.slice(1));
  }

  /** A browser fires `error` on an image whose signed address has expired. */
  function failExpiredImages(): void {
    for (const img of document.querySelectorAll("img")) {
      const expires = Number(
        new URL(img.getAttribute("src") ?? "", "https://cdn.test").searchParams.get("expires"),
      );
      if (expires <= Date.now()) fireEvent.error(img);
    }
  }

  // Expected to fail until STA-275 is fixed: the page keeps the addresses it
  // got when it opened, so photos the visitor reaches after an hour show as
  // broken images until the visitor reloads.
  it.fails(
    "still loads every photo the visitor reaches by scrolling or by opening it large (PHOTOS-SHARE-052)",
    async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      linkServer([ids("a", 3), ids("b", 3)]);
      render(<PublicAlbumPage linkToken={TOKEN} />);
      expect(await screen.findAllByRole("button", { name: "Open photo" })).toHaveLength(3);

      await act(() => vi.advanceTimersByTimeAsync(HOUR + 60_000));

      // The visitor scrolls down, then opens the first photo large.
      act(() => scrollToEnd());
      await waitFor(() => expect(screen.getAllByRole("button", { name: "Open photo" })).toHaveLength(6));
      fireEvent.click(screen.getAllByRole("button", { name: "Open photo" })[0]!);
      expect(screen.getByRole("dialog")).toBeDefined();

      await waitFor(
        () => {
          failExpiredImages();
          expect(expiredImages(), "photos showing as broken images").toEqual([]);
        },
        { timeout: 3000 },
      );
    },
  );
});

describe("an album whose photos are all still uploading", () => {
  // Expected to fail until STA-284 is fixed: the page shows the album's title
  // and "0 items" with no explanation.
  it.fails(
    "says how many photos are on their way, and to try again in a few minutes (PHOTOS-SHARE-053)",
    async () => {
      linkServer([[]], { title: "Summer", pending: 5 });
      render(<PublicAlbumPage linkToken={TOKEN} />);
      await waitFor(() => expect(document.body.textContent).not.toMatch(/Loading/));

      const text = document.body.textContent ?? "";
      expect(text).toMatch(/\b(5|five)\b[^.]*still uploading/i);
      expect(text).toMatch(/try again in a few minutes/i);
    },
  );
});
