// @vitest-environment jsdom
/**
 * What the member sees when the library list does not come back: a busy
 * deployment, a brief network failure, a stopped data server (PHOTOS-LIB-017,
 * PHOTOS-LIB-018, PHOTOS-LIB-019).
 *
 * The shell renders whole, with the real freshness hook and the real data
 * client. Only `fetch`, the albums list and the live-update stream are stubbed,
 * so each answer the library route gives travels the path a browser's would.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, cleanup } from "@testing-library/react";
import { canonicalTarget, currentRenditionPolicies } from "../src/photos-lib/rendition-policy";
import type { PhotoRecord } from "../src/lib/data-server-client";

const POLICIES = currentRenditionPolicies();

vi.mock("../src/lib/use-albums", () => ({
  useAlbums: () => ({
    albums: [],
    loading: false,
    error: null,
    links: { available: true, links: [] },
    reloadLinks: async () => {},
    linkOf: () => null,
    photoLinkOf: () => null,
    linkedAlbumIds: new Set<string>(),
    create: async () => undefined,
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

/** The live-update stream the local page listens on; a test sends its messages. */
let stream: { onmessage: ((event: MessageEvent) => void) | null } | null = null;

class FakeEventSource {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    stream = this;
  }
  close(): void {}
}

/** One photo as Photos' library route returns it. */
function record(id: string, day: string): PhotoRecord {
  return {
    id,
    type: "image",
    mime_type: "image/jpeg",
    size_bytes: 1024,
    created_at: `${day}T10:00:00.000Z`,
    updated_at: `${day}T10:00:00.000Z`,
    sync_status: "synced",
    content_hash: id,
    object_storage_key: `shared/image/${id}`,
    original_filename: `${id}.jpg`,
    parent_id: null,
    metadata: { recordId: id, width: 4000, height: 3000, captured_at: `${day}T10:00:00.000Z` },
  };
}

/** The renditions route: a ready file for every record asked about. */
function renditionsAnswer(body: string) {
  const { requests } = JSON.parse(body) as {
    requests: Array<{ recordId: string; requiredLongEdge: number }>;
  };
  return {
    policies: POLICIES,
    results: requests.map(({ recordId, requiredLongEdge }) => {
      const target = canonicalTarget(POLICIES.still, requiredLongEdge);
      return {
        recordId,
        status: "resolved" as const,
        mediaKind: "still" as const,
        policyVersion: POLICIES.still.version,
        canonicalTargetLongEdge: target,
        decision: {
          ideal: {
            id: `${recordId}-${target}`,
            available: true,
            longEdge: target,
            width: target,
            height: Math.round(target * 0.75),
            url: `https://files.test/${recordId}-${target}`,
          },
        },
      };
    }),
  };
}

/**
 * The answers the library route gives, one per request, in order; the last one
 * repeats. A function answers by throwing, as `fetch` does when the network is
 * down.
 */
let libraryAnswers: Array<() => Response> = [];
let libraryCalls = 0;

function libraryPage(records: PhotoRecord[]): () => Response {
  return () => new Response(JSON.stringify({ records, policies: POLICIES, hasMore: false }));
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

async function settle() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
  }
}

async function renderShell() {
  render(
    <PhotoProvider>
      <Shell />
    </PhotoProvider>,
  );
  await settle();
}

function tileIds(): string[] {
  return [...document.querySelectorAll("[data-record-id]")].map((el) => el.getAttribute("data-record-id")!);
}

beforeEach(() => {
  libraryAnswers = [];
  libraryCalls = 0;
  stream = null;
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("IntersectionObserver", OnScreenObserver);
  vi.stubGlobal("EventSource", FakeEventSource);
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
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      // The local page: no gateway, so the shell listens on the live stream.
      if (path.includes("starkeep-runtime-config")) return new Response(JSON.stringify({}));
      if (path.includes("/api/photos/renditions")) {
        return new Response(JSON.stringify(renditionsAnswer(String(init?.body))));
      }
      if (path.startsWith("/api/photos/library")) {
        const answer = libraryAnswers[Math.min(libraryCalls, libraryAnswers.length - 1)]!;
        libraryCalls += 1;
        return answer();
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

describe("the library list when it does not come back", () => {
  // STA-209: only the requests for file links retry a throttled answer; the
  // library list shows the 503 instead.
  it.fails("shows the library and no error after the deployment turns the list away for a moment (PHOTOS-LIB-017)", async () => {
    libraryAnswers = [
      () => new Response(JSON.stringify({ message: "Service Unavailable" }), { status: 503 }),
      libraryPage([record("beach", "2026-12-03")]),
    ];
    await renderShell();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 4500));
    });
    await settle();
    expect(screen.queryByRole("alert")?.textContent ?? null).toBeNull();
    expect(tileIds()).toEqual(["beach"]);
  }, 10_000);

  // STA-210: nothing clears the error once the library loads again; only an
  // upload or a reload does.
  it.fails("drops the error once a new photo reaches the library after a brief network failure (PHOTOS-LIB-018)", async () => {
    libraryAnswers = [
      () => {
        throw new TypeError("Failed to fetch");
      },
      libraryPage([record("new", "2026-12-04")]),
    ];
    await renderShell();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(stream).not.toBeNull();
    await act(async () => {
      stream!.onmessage?.(new MessageEvent("message", { data: "{}" }));
    });
    await settle();
    expect(tileIds()).toEqual(["new"]);
    expect(screen.queryByRole("alert")?.textContent ?? null).toBeNull();
  });

  // STA-196: the page shows the failed request's path, status and body.
  it.fails("says in plain words that the library cannot be reached, with no path or status code (PHOTOS-LIB-019)", async () => {
    // Photos' own server stays up; its library route throws when the data
    // server it asks is gone, and the framework answers 500.
    libraryAnswers = [() => new Response("Internal Server Error", { status: 500 })];
    await renderShell();
    const alert = screen.getByRole("alert").textContent ?? "";
    expect(alert).not.toMatch(/\/api\//);
    expect(alert).not.toMatch(/\b500\b/);
    expect(alert).toMatch(/library/i);
  });
});
