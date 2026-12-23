// @vitest-environment jsdom
/**
 * Late changes on an open page of cloud Photos, which asks for changes every 30
 * seconds, and what those checks cost while nothing changes.
 *
 * The whole page renders over Photos' real library route and a fake data plane
 * (`album-fake-plane.tsx`), on a clock that the tests move.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

vi.hoisted(() => {
  vi.stubEnv("STARKEEP_FORCE_REMOTE", "true");
  vi.stubEnv("STARKEEP_APP_CLIENT_MODE", "cloud");
  vi.stubEnv("STARKEEP_APP_BASE_PATH", "/apps/photos");
});

const signedFetch = vi.fn();

// The member is signed in. `albums-in-the-cloud.test.tsx` says why the gate is mocked.
vi.mock("../src/lib/photos-route-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/photos-route-server")>()),
  authorizePhotosRoute: async () => ({
    fetch: (path: string, init?: RequestInit) => signedFetch(path, init),
  }),
}));

import { FakePlane, MEASURED, OnScreenObserver, PhotosPage, tileIds } from "./album-fake-plane";

const ONE_CHECK_MS = 30_000;
const PHONE = "phone";

let plane: FakePlane;
/** The page's requests to its own server, as `METHOD path`. */
let asked: string[];

beforeEach(() => {
  plane = new FakePlane();
  asked = [];
  window.history.replaceState(null, "", "/apps/photos/");
  signedFetch.mockReset();
  signedFetch.mockImplementation((path: string, init?: RequestInit) => plane.signed(path, init));
  const answer = plane.browserFetch({
    runtimeConfig: { apiGatewayUrl: "https://gw.test", lambdaConcurrency: 10 },
    basePath: "/apps/photos",
  });
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${new URL(input, "http://photos.test").pathname}`);
    return answer(input, init);
  });
  vi.stubGlobal("IntersectionObserver", OnScreenObserver);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(MEASURED);
  for (const level of ["log", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.useFakeTimers();
  for (let i = 1; i <= 3; i++) plane.addPhoto(`p${i}`, `2026-11-${30 - i}T12:00:00.000Z`);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(() => {
  vi.unstubAllEnvs();
});

async function pass(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function openCloudPhotos(): Promise<void> {
  render(<PhotosPage />);
  await pass(1_000);
}

describe("an open page of cloud Photos", () => {
  it("shows late photos and drops a late deletion with its next check", async () => {
    await openCloudPhotos();
    plane.addPhoto("added", "2026-12-03T09:00:00.000Z", { updatedAt: "2026-12-03T10:00:00.000Z" });
    plane.removeRecord("p1", "2026-12-03T10:00:00.000Z");
    await pass(ONE_CHECK_MS);
    expect(tileIds()).toEqual(["added", "p2", "p3"]);
    plane.addPhoto("late", "2026-11-28T18:00:00.000Z", { updatedAt: "2026-12-02T10:00:00.000Z", writer: PHONE });
    plane.removeRecord("p3", "2026-12-02T10:00:01.000Z", PHONE);
    await pass(ONE_CHECK_MS);
    expect(tileIds()).toEqual(["added", "late", "p2"]);
  });

  it.each([
    ["one request per check", true, 120],
    ["two requests per check on an older data server", false, 240],
  ])("costs %s in an hour without a change", async (_name, answersChanges, requests) => {
    plane.answersChanges = answersChanges;
    await openCloudPhotos();
    await pass(ONE_CHECK_MS);
    asked.length = 0;
    signedFetch.mockClear();
    await pass(60 * 60_000);
    expect(asked).toHaveLength(requests);
    expect(signedFetch).toHaveBeenCalledTimes(requests);
  });

  const BUSY = () => Response.json({ message: "Service Unavailable" }, { status: 503 });
  /** The page's requests for photos, without those for their files. */
  const forPhotos = () => asked.filter((request) => request.includes("/photos/library"));

  it("asks once per check while the cloud fails, also after it refused the page's value", async () => {
    await openCloudPhotos();
    plane.access += 1;
    let answers = 1;
    signedFetch.mockImplementation(async (path: string, init?: RequestInit) =>
      answers-- > 0 ? plane.signed(path, init) : BUSY(),
    );
    await pass(ONE_CHECK_MS);
    asked.length = 0;
    await pass(10 * 60_000);
    expect(forPhotos()).toHaveLength(20);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    asked.length = 0;
    await pass(10 * 60_000);
    expect(forPhotos()).toHaveLength(0);
  });

  it("asks for one page per check while the cloud gives no value, however many have loaded", async () => {
    plane.pageSize = 1;
    signedFetch.mockImplementation(async (path: string, init?: RequestInit) =>
      path === "/data/records/changes" ? BUSY() : plane.signed(path, init),
    );
    await openCloudPhotos();
    expect(tileIds()).toEqual(["p1", "p2"]);
    asked.length = 0;
    await pass(10 * ONE_CHECK_MS);
    expect(forPhotos()).toHaveLength(10);
  });
});
