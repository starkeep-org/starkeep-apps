// @vitest-environment jsdom
/**
 * How the app shell treats a photo whose files have not reached this surface
 * yet: the grid leaves it out and the viewer steps past it, while its album
 * still counts it and a link still opens it (PHOTOS-SHARE-065, PHOTOS-SHARE-068,
 * PHOTOS-SHARE-069).
 *
 * The shell renders whole. Only the library load and the albums list are
 * stubbed; the renditions answers come through the real cache, as each tile
 * asks for them.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, cleanup, fireEvent, within } from "@testing-library/react";
import type { AppImage } from "../src/photos-lib";
import type { Album } from "../src/photos-lib/client";
import { canonicalTarget, currentRenditionPolicies } from "../src/photos-lib/rendition-policy";
import { RETRY_START_MS } from "../src/lib/rendition-resolution-client";
import { photoPath } from "../src/lib/photo-route";

const POLICIES = currentRenditionPolicies();

/** The library the stubbed load hands the shell. */
let library: AppImage[] = [];
/** Where the page after it starts, and the photos that page holds. */
let nextCursor: string | null = null;
let nextPage: string[] = [];
/** The albums the stubbed albums list holds. */
let albumList: Album[] = [];
/** Records whose renditions answer says no file can load yet. */
let waitingIds = new Set<string>();

vi.mock("../src/lib/usePhotoFreshness", async () => {
  const { useEffect } = await import("react");
  return {
    usePhotoFreshness: (options: {
      onInitialLoad: (images: AppImage[], nextCursor: string | null) => void;
      onPolicies?: (policies: typeof POLICIES) => void;
      onLoadingChange: (loading: boolean) => void;
    }) => {
      useEffect(() => {
        options.onPolicies?.(POLICIES);
        options.onInitialLoad(library, nextCursor);
        options.onLoadingChange(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return { kick: () => {} };
    },
  };
});

vi.mock("../src/lib/use-albums", () => ({
  useAlbums: () => ({
    albums: albumList,
    loading: false,
    error: null,
    links: { available: true, links: [] },
    reloadLinks: async () => {},
    linkOf: () => null,
    photoLinkOf: () => null,
    linkedAlbumIds: new Set<string>(),
    create: async () => albumList[0],
    rename: async () => {},
    setCover: async () => {},
    remove: async () => {},
    addMembers: async () => {},
    removeMembers: async () => {},
  }),
}));

const { PhotosAppInner } = await import("../app");
const { PhotoProvider, usePhotoContext, RenditionResolutionProvider } = await import("../src/photos-ui");
const { CoverImageProvider } = await import("../src/lib/CoverImage");

/** Every observed element counts as on screen at once. */
class OnScreenObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(target: Element): void {
    queueMicrotask(() =>
      this.callback(
        [{ target, isIntersecting: true } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      ),
    );
  }
  disconnect(): void {}
  unobserve(): void {}
}

function photo(id: string, day: string, albumIds: string[] = []): AppImage {
  return {
    id,
    mimeType: "image/jpeg",
    objectStorageKey: `common-data/image/${id}`,
    sizeBytes: 8 * 1024 * 1024,
    createdAt: `${day}T10:00:00.000Z`,
    updatedAt: `${day}T10:00:00.000Z`,
    parentId: null,
    derivedKind: null,
    variants: {},
    thumbHash: null,
    width: 4000,
    height: 3000,
    exif: {
      capturedAt: `${day}T10:00:00.000Z`,
      cameraMake: null,
      cameraModel: null,
      fNumber: null,
      exposureTime: null,
      iso: null,
      lensModel: null,
      gpsLat: null,
      gpsLon: null,
      present: null,
      orientation: null,
    },
    originalFilename: `${id}.jpg`,
    effectiveDateTaken: `${day}T10:00:00.000Z`,
    albumIds,
  };
}

function album(id: string, title: string): Album {
  return { id, title, coverRecordId: null, createdAtMs: Date.parse("2026-12-01T00:00:00.000Z") };
}

/** The renditions route: a ready file for every record not waiting. */
function renditionsAnswer(body: string) {
  const { requests } = JSON.parse(body) as {
    requests: Array<{ recordId: string; requiredLongEdge: number }>;
  };
  return {
    policies: POLICIES,
    results: requests.map(({ recordId, requiredLongEdge }) => {
      const target = canonicalTarget(POLICIES.still, requiredLongEdge);
      const waiting = waitingIds.has(recordId);
      return {
        recordId,
        status: "resolved" as const,
        mediaKind: "still" as const,
        policyVersion: POLICIES.still.version,
        canonicalTargetLongEdge: target,
        decision: waiting
          ? { ideal: { longEdge: target, available: false, state: "awaiting-upload" } }
          : {
              ideal: {
                id: `${recordId}-${target}`,
                available: true,
                longEdge: target,
                width: target,
                height: Math.round(target * 0.75),
                url: `https://files.test/${recordId}-${target}`,
              },
            },
        ...(waiting ? { loadable: false } : {}),
      };
    }),
  };
}

function Shell() {
  const { state } = usePhotoContext();
  return (
    <RenditionResolutionProvider policies={state.policies}>
      <CoverImageProvider>
        <PhotosAppInner />
      </CoverImageProvider>
    </RenditionResolutionProvider>
  );
}

/** Render the shell and let the tiles' renditions answers land. */
async function renderShell() {
  render(
    <PhotoProvider>
      <Shell />
    </PhotoProvider>,
  );
  await settle();
}

async function settle() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
  }
}

beforeEach(() => {
  library = [];
  nextCursor = null;
  albumList = [];
  waitingIds = new Set();
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("IntersectionObserver", OnScreenObserver);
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
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("starkeep-runtime-config")) {
        return new Response(JSON.stringify({ apiGatewayUrl: "https://gw.invalid", lambdaConcurrency: 10 }));
      }
      if (String(url).includes("/api/photos/renditions")) {
        return new Response(JSON.stringify(renditionsAnswer(String(init?.body))));
      }
      if (String(url).includes("/api/photos/library?cursor=")) {
        const records = nextPage.map((id) => ({
          id,
          type: "image",
          mime_type: "image/jpeg",
          created_at: "2026-11-01T10:00:00.000Z",
          updated_at: "2026-11-01T10:00:00.000Z",
          parent_id: null,
          metadata: { width: 4000, height: 3000, captured_at: "2026-11-01T10:00:00.000Z" },
        }));
        return new Response(JSON.stringify({ policies: POLICIES, records, nextCursor: null }));
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("an album whose photos wait for their files (PHOTOS-SHARE-069)", () => {
  beforeEach(() => {
    albumList = [album("beach", "Beach")];
    library = [
      photo("shown", "2026-12-03"),
      photo("wait-1", "2026-12-02", ["beach"]),
      photo("wait-2", "2026-12-01", ["beach"]),
    ];
    waitingIds = new Set(["wait-1", "wait-2"]);
  });

  it("counts every photo on the album's card", async () => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Albums" }));
    await settle();
    const card = screen.getByRole("button", { name: "Open album Beach" });
    expect(within(card).getByText("2 photos")).toBeTruthy();
  });

  it("counts every photo in the album's heading, with no message under it", async () => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Albums" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Open album Beach" }));
    await settle();
    expect(screen.getByText("2 photos")).toBeTruthy();
    expect(screen.queryByText(/This album is empty/)).toBeNull();
    expect(screen.queryByText(/No photos yet/)).toBeNull();
    expect(screen.queryByText("Loading...")).toBeNull();
  });

  it("still tells the member how to fill an album that holds no photos", async () => {
    albumList = [album("beach", "Beach"), album("empty", "Garden")];
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Albums" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Open album Garden" }));
    await settle();
    expect(screen.getByText(/This album is empty/)).toBeTruthy();
  });
});

describe("a library whose photos all wait for their files", () => {
  it("says nothing about an empty library", async () => {
    library = [photo("wait-1", "2026-12-02"), photo("wait-2", "2026-12-01")];
    waitingIds = new Set(["wait-1", "wait-2"]);
    await renderShell();
    expect(screen.queryByText(/No photos yet/)).toBeNull();
    expect(screen.queryByText("Loading...")).toBeNull();
  });
});

describe("a first page whose photos all wait for their files", () => {
  it("goes on to the next page, whose photos the member can see", async () => {
    // The tiles leave the grid before its end comes into view.
    vi.stubGlobal(
      "IntersectionObserver",
      class extends OnScreenObserver {
        private live = true;
        override observe(target: Element): void {
          if (target.getAttribute("data-testid") !== "grid-end") return super.observe(target);
          setTimeout(() => this.live && super.observe(target), 80);
        }
        override disconnect(): void {
          this.live = false;
        }
      },
    );
    library = [photo("wait-1", "2026-12-02"), photo("wait-2", "2026-12-01")];
    waitingIds = new Set(["wait-1", "wait-2"]);
    nextCursor = "next";
    nextPage = ["older"];
    await renderShell();
    expect(tileIds()).toEqual(["older"]);
    expect(screen.queryByText(/No photos yet/)).toBeNull();
  });
});

const tileIds = () =>
  screen.queryAllByTestId("photo-tile").map((tile) => tile.getAttribute("data-record-id"));

describe("a photo whose files have not reached this surface (PHOTOS-SHARE-065)", () => {
  beforeEach(() => {
    library = [photo("newer", "2026-12-03"), photo("waiting", "2026-12-02"), photo("older", "2026-12-01")];
    waitingIds = new Set(["waiting"]);
  });

  it("leaves the grid once its tile's answer finds no file", async () => {
    await renderShell();
    expect(tileIds()).toEqual(["newer", "older"]);
  });

  it("comes back to the grid once a file arrives, without a reload", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      await renderShell();
      expect(tileIds()).toEqual(["newer", "older"]);
      waitingIds = new Set();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(RETRY_START_MS + 100);
      });
      await settle();
      expect(tileIds()).toEqual(["newer", "waiting", "older"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the viewer and a photo whose files have not reached this surface (PHOTOS-SHARE-068)", () => {
  beforeEach(() => {
    library = [photo("newer", "2026-12-03"), photo("waiting", "2026-12-02"), photo("older", "2026-12-01")];
    waitingIds = new Set(["waiting"]);
  });

  const viewerShows = () => screen.getByTestId("photo-viewer").getAttribute("data-record-id");

  it("steps past the photo", async () => {
    await renderShell();
    fireEvent.click(screen.getAllByTestId("photo-tile")[0]!);
    await settle();
    expect(viewerShows()).toBe("newer");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await settle();
    expect(viewerShows()).toBe("older");
  });

  it("keeps the photo open when a link opened it", async () => {
    window.history.replaceState(null, "", photoPath("waiting"));
    await renderShell();
    expect(viewerShows()).toBe("waiting");
    expect(window.location.pathname).toBe(photoPath("waiting"));
  });
});
