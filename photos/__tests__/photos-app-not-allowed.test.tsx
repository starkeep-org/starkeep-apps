// @vitest-environment jsdom
/**
 * What a member sees in cloud Photos when the cloud refuses the account,
 * because a cloud operator limited it to other apps (PHOTOS-SHARE-099 to
 * PHOTOS-SHARE-101).
 *
 * The shell renders whole, with the real freshness hook, albums hook and data
 * client. Only `fetch` is stubbed. It answers as Photos' own routes do for a
 * refused account: the library route passes the cloud's refusal on, and the
 * albums route answers 502 with its own sentence.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { currentRenditionPolicies } from "../src/photos-lib/rendition-policy";

const SENTENCE = "This account cannot use Photos on this cloud.";
const POLICIES = currentRenditionPolicies();
/** A little more than the page's poll interval. */
const ONE_POLL_MS = 31_000;

const PHOTO = {
  id: "beach",
  type: "image",
  mime_type: "image/jpeg",
  size_bytes: 1024,
  created_at: "2026-12-03T10:00:00.000Z",
  updated_at: "2026-12-03T10:00:00.000Z",
  sync_status: "synced",
  content_hash: "beach",
  object_storage_key: "common-data/image/beach",
  original_filename: "beach.jpg",
  parent_id: null,
  metadata: { recordId: "beach", width: 4000, height: 3000, captured_at: "2026-12-03T10:00:00.000Z" },
};
const ALBUM = { id: "11111111-1111-4111-8111-111111111111", title: "Harbour", coverRecordId: null };

let refused = false;
let calls: string[] = [];
const savedForceRemote = process.env.STARKEEP_FORCE_REMOTE;

function answer(url: string): Response {
  if (url.includes("starkeep-runtime-config")) {
    return Response.json({ apiGatewayUrl: "https://gw.test", lambdaConcurrency: 10 });
  }
  if (url.startsWith("/api/photos/library")) {
    return refused
      ? Response.json({ error: SENTENCE, code: "APP_NOT_ALLOWED" }, { status: 403 })
      : Response.json({ records: url.includes("deleted=only") ? [] : [PHOTO], policies: POLICIES, hasMore: false });
  }
  if (refused && url.endsWith("/files/presign")) {
    return Response.json({ error: SENTENCE, code: "APP_NOT_ALLOWED" }, { status: 403 });
  }
  if (refused && url === "/api/photos/cover") {
    return Response.json({ error: SENTENCE, code: "APP_NOT_ALLOWED" }, { status: 403 });
  }
  if (url === "/api/albums") {
    return refused
      ? Response.json({ error: "The albums couldn't be read." }, { status: 502 })
      : Response.json({ albums: [ALBUM], deletedIds: [] });
  }
  if (url === "/api/public-links") {
    return Response.json({ available: true, mayPublish: true, viewerBaseUrl: null, links: [] });
  }
  return Response.json({}, { status: 404 });
}

/** Let `ms` pass on the page's clock, with everything that it starts. */
async function pass(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Cloud Photos, freshly loaded, as `App` nests it behind the sign-in. */
async function openCloudPhotos() {
  vi.resetModules();
  const { PhotosAppInner } = await import("../app");
  const { PhotoProvider, usePhotoContext, RenditionResolutionProvider } = await import("../src/photos-ui");
  const { CoverImageProvider } = await import("../src/lib/CoverImage");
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
  render(
    <PhotoProvider>
      <Shell />
    </PhotoProvider>,
  );
  await pass(500);
}

const tiles = () => document.querySelectorAll("[data-record-id]").length;
const tab = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  refused = false;
  calls = [];
  process.env.STARKEEP_FORCE_REMOTE = "true";
  window.history.replaceState(null, "", "/");
  vi.useFakeTimers();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe(): void {}
      disconnect(): void {}
      unobserve(): void {}
    },
  );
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
    vi.fn(async (url: string) => {
      calls.push(String(url));
      return answer(String(url));
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (savedForceRemote === undefined) delete process.env.STARKEEP_FORCE_REMOTE;
  else process.env.STARKEEP_FORCE_REMOTE = savedForceRemote;
});

describe("an account that may not use Photos", () => {
  it("reads the sentence in place of the library and the albums, and can still sign out (PHOTOS-SHARE-099)", async () => {
    refused = true;
    await openCloudPhotos();
    // The sentence alone: no raw request, no loading line, no upload.
    expect(screen.getAllByRole("alert").map((el) => el.textContent)).toEqual([SENTENCE]);
    expect(document.body.textContent).not.toMatch(/\/api\/|\b403\b|Loading/);
    expect(screen.queryByRole("button", { name: /upload/i })).toBeNull();
    expect(calls).not.toContain("/api/session/refresh");

    fireEvent.click(tab("Albums"));
    await pass(0);
    expect(screen.getAllByRole("alert").map((el) => el.textContent)).toEqual([SENTENCE]);

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    // A cover image is an upload too.
    expect(screen.queryByRole("button", { name: /cover/i })).toBeNull();
  });

  it("replaces the photos on an open page without a reload (PHOTOS-SHARE-100)", async () => {
    await openCloudPhotos();
    expect(tiles()).toBe(1);

    refused = true;
    await pass(ONE_POLL_MS);
    expect(screen.getAllByRole("alert").map((el) => el.textContent)).toEqual([SENTENCE]);
    expect(tiles()).toBe(0);
  });

  it("closes an open photo with the library, and opens it again once the account may use Photos", async () => {
    window.history.replaceState(null, "", "/photo/beach");
    await openCloudPhotos();
    const viewerOpen = () => screen.queryByRole("button", { name: "Close" }) !== null;
    expect(viewerOpen()).toBe(true);

    refused = true;
    await pass(ONE_POLL_MS);
    expect(viewerOpen()).toBe(false);

    refused = false;
    await pass(ONE_POLL_MS);
    expect(viewerOpen()).toBe(true);
  });

  it("reads the sentence at once when an upload is the first request that the cloud refuses", async () => {
    await openCloudPhotos();
    refused = true;
    // Real time: the page reads and hashes the file outside the faked clock.
    vi.useRealTimers();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], "new.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(screen.getAllByRole("alert").map((el) => el.textContent)).toEqual([SENTENCE]));
    // In place of the photos, not in a banner above them.
    expect(tiles()).toBe(0);
    expect(calls.some((url) => url.endsWith("/files/presign"))).toBe(true);
    expect(calls).not.toContain("/api/session/refresh");
  });

  it("shows the library and the albums again without a reload (PHOTOS-SHARE-101)", async () => {
    refused = true;
    await openCloudPhotos();
    expect(screen.getByRole("alert").textContent).toBe(SENTENCE);

    refused = false;
    await pass(ONE_POLL_MS);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(tiles()).toBe(1);

    fireEvent.click(tab("Albums"));
    await pass(0);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Harbour")).toBeTruthy();
  });
});
