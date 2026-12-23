// @vitest-environment jsdom
/**
 * Removing the cover image, with the banner and the settings controls rendered
 * over Photos' real cover route and a fake data plane that holds one cover.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

/** What the data plane answers for the cover file, by method. */
const signedFetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();

vi.mock("../src/lib/photos-route-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/photos-route-server")>()),
  authorizePhotosRoute: async () => ({ fetch: signedFetch }),
}));

import { CoverImageBanner, CoverImageControls, CoverImageProvider } from "../src/lib/CoverImage";
import * as cover from "../src/routes/photos/cover";

const COVER_URL = "https://files.test/cover";
const NOT_REMOVED = "The cover image couldn't be removed.";

/** The data plane's cover, or null once it is gone. */
let stored: string | null;
/** What the data plane answers to a deletion in place of making it. */
let turnedAway: (() => Response) | null;

beforeEach(() => {
  stored = COVER_URL;
  turnedAway = null;
  signedFetch.mockImplementation(async (_path, init) => {
    if (init?.method === "DELETE") {
      if (turnedAway) return turnedAway();
      stored = null;
      return Response.json({ ok: true });
    }
    return stored ? Response.json({ url: stored }) : Response.json({ error: "Not found" }, { status: 404 });
  });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const req = new Request(new URL(url, "http://photos.test"), init);
    return req.method === "DELETE" ? cover.DELETE(req) : cover.GET(req);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openWithCover(): Promise<void> {
  render(
    <CoverImageProvider>
      <CoverImageBanner />
      <CoverImageControls />
    </CoverImageProvider>,
  );
  await screen.findByAltText("App cover");
}

/** Press "Remove" and wait for the answer. */
async function pressRemove(): Promise<void> {
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Remove" })));
  await vi.waitFor(() => expect(screen.queryByText("Saving…")).toBeNull());
}

describe("removing the cover image", () => {
  it("takes the banner away and offers to set a cover again (PHOTOS-LIB-073)", async () => {
    await openWithCover();
    await pressRemove();
    expect(screen.queryByAltText("App cover")).toBeNull();
    expect(screen.getByRole("button", { name: "Set cover" })).toBeTruthy();
    expect(stored).toBeNull();
  });

  it("keeps the banner and says so when the cover could not be removed (PHOTOS-LIB-085)", async () => {
    await openWithCover();
    // API Gateway's answer while the deployment is busy, and a data server's own.
    for (const answer of [
      () => Response.json({ message: "Service Unavailable" }, { status: 503 }),
      () => Response.json({ error: "disk I/O error" }, { status: 400 }),
    ]) {
      turnedAway = answer;
      await pressRemove();
      expect(screen.getByAltText("App cover").getAttribute("src")).toBe(COVER_URL);
      expect(screen.getByText(NOT_REMOVED)).toBeTruthy();
    }

    // The next try works, and the message goes.
    turnedAway = null;
    await pressRemove();
    expect(screen.queryByAltText("App cover")).toBeNull();
    expect(screen.queryByText(NOT_REMOVED)).toBeNull();
  });

  it("says so in the same words when nothing answers", async () => {
    await openWithCover();
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    await pressRemove();
    expect(screen.getByAltText("App cover")).toBeTruthy();
    expect(screen.getByText(NOT_REMOVED)).toBeTruthy();
  });
});
