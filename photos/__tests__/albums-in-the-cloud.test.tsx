// @vitest-environment jsdom
/**
 * Albums in cloud Photos when the deployment is too busy to answer, with the
 * whole page rendered over Photos' real album and library routes and a fake
 * data plane (`album-fake-plane.tsx`).
 *
 * Cloud Photos: the build is the remote one, mounted at `/apps/photos`, and
 * the runtime config names a gateway, so the page polls instead of listening
 * on a local event stream. A busy deployment is the gateway turning a request
 * away with 503 before Photos' function runs.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";

vi.hoisted(() => {
  vi.stubEnv("STARKEEP_FORCE_REMOTE", "true");
  vi.stubEnv("STARKEEP_APP_CLIENT_MODE", "cloud");
  vi.stubEnv("STARKEEP_APP_BASE_PATH", "/apps/photos");
});

const signedFetch = vi.fn();

vi.mock("@starkeep/app-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@starkeep/app-client")>();
  return {
    ...actual,
    loadAppCredentials: async () => ({ appId: "photos", hmacSecret: "s", dataServerUrl: "http://data.test" }),
    signedFetch: (...args: unknown[]) => signedFetch(...args),
  };
});
// The member is signed in. The session gate is not under test, and the
// platform's session module does not stay mocked across the routes' dynamic
// imports under jsdom, so the gate itself answers "signed in".
vi.mock("../src/lib/photos-route-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/photos-route-server")>()),
  authorizePhotosRoute: async () => ({
    fetch: (path: string, init?: RequestInit) => signedFetch({}, path, init),
  }),
}));

import {
  collectUnhandledRejections,
  FakeEventSource,
  FakePlane,
  MEASURED,
  OnScreenObserver,
  openPhotos,
  settle,
  tileIds,
} from "./album-fake-plane";

const BEACH = "b".repeat(32);
const BUSY = () => Response.json({ message: "Service Unavailable" }, { status: 503 });

let plane: FakePlane;
/** The requests the gateway turns away, as `METHOD path` patterns. */
let busy: RegExp | null;

beforeEach(() => {
  plane = new FakePlane();
  busy = null;
  window.history.replaceState(null, "", "/apps/photos/");
  signedFetch.mockReset();
  signedFetch.mockImplementation((_creds: unknown, path: string, init?: RequestInit) => plane.signed(path, init));
  vi.stubGlobal(
    "fetch",
    vi.fn(
      plane.browserFetch({
        runtimeConfig: { apiGatewayUrl: "https://gw.test", lambdaConcurrency: 10 },
        basePath: "/apps/photos",
        gateway: (method, path) => (busy?.test(`${method} ${path}`) ? BUSY() : null),
      }),
    ),
  );
  vi.stubGlobal("IntersectionObserver", OnScreenObserver);
  vi.stubGlobal("EventSource", FakeEventSource);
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

afterAll(() => {
  vi.unstubAllEnvs();
});

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(element);
  });
  await settle();
}

/** Everything Photos says in an alert, a status line or a dialog. */
function messages(): string {
  return [...document.querySelectorAll('[role="alert"], [role="status"], [role="dialog"]')]
    .map((el) => el.textContent ?? "")
    .join("\n");
}

describe("the pictures of public links in cloud Photos", () => {
  it("go out at an opening without a wait for a sync, which a browser has none of", async () => {
    plane.keepsPictures = true;
    plane.addAlbum(BEACH, "Beach");
    plane.addPhoto("pier", "2026-06-03T12:00:00.000Z", { albums: [BEACH] });
    plane.addAlbumLink(BEACH, "Beach").preview = null;
    await openPhotos();
    await settle();
    expect(plane.pictures).toEqual([{ by: "change", photoId: "pier" }]);
    expect(plane.synced).toBe(0);
  });
});

describe("albums when cloud Photos is too busy to answer", () => {
  // Expected to fail until STA-262 is fixed: the form keeps the name but says
  // nothing, so the member cannot tell that no album was made.
  it.fails("keeps the typed name in the form and says the album could not be saved (PHOTOS-SHARE-007)", async () => {
    await openPhotos();
    await click(screen.getByRole("button", { name: "Albums" }));
    await click(screen.getByRole("button", { name: "New album" }));
    const field = screen.getByRole("textbox") as HTMLInputElement;
    await act(async () => {
      fireEvent.change(field, { target: { value: "Summer 2026" } });
    });

    busy = /^POST \/api\/albums$/;
    // Under jsdom a click on a disabled button still reaches React, so the
    // enabled state is asserted rather than left to the click.
    const create = screen.getByRole("button", { name: "Create" }) as HTMLButtonElement;
    expect(create.disabled).toBe(false);
    await collectUnhandledRejections(() => click(create));

    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("Summer 2026");
    const said = messages();
    expect(said).toMatch(/could ?n[o']t be saved|was ?n[o']t saved/i);
    expect(said).toMatch(/try again/i);
    expect(plane.albums.size).toBe(0);
  });

  // Expected to fail until STA-265 is fixed: the selection bar says only that
  // the cloud isn't answering, so nothing on screen says the photo is still there.
  it.fails("says the photo could not be removed, and keeps it in the album (PHOTOS-SHARE-017)", async () => {
    plane.addAlbum(BEACH, "Beach");
    plane.addRecord("a", [BEACH]);
    await openPhotos();
    await click(screen.getByRole("button", { name: "Albums" }));
    await click(screen.getByRole("button", { name: "Open album Beach" }));
    const tile = document.querySelector('[data-record-id="a"]') as HTMLElement;
    await act(async () => {
      fireEvent.pointerEnter(tile, { pointerType: "mouse" });
    });
    await click(screen.getByRole("checkbox", { name: "Select a.jpg" }));

    busy = /^POST \/api\/albums\/[0-9a-f]+\/members$/;
    await click(screen.getByRole("button", { name: "Remove from album" }));

    const said = messages();
    expect(said).toMatch(/could ?n[o']t be removed|was ?n[o']t removed/i);
    expect(said).toMatch(/try again/i);
    expect(tileIds()).toEqual(["a"]);
    expect(plane.records.get("a")!.albums.has(BEACH)).toBe(true);
  });
});
