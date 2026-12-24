// @vitest-environment jsdom
/** Photos on a computer has no views: it offers none, and asks for none (PHOTOS-SHARE-120). */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const signedFetch = vi.fn();
vi.mock("../src/lib/photos-route-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/photos-route-server")>()),
  authorizePhotosRoute: async () => ({
    fetch: (path: string, init?: RequestInit) => signedFetch(path, init),
  }),
}));

import { App } from "../app";
import { takeViewCode } from "../src/lib/view-code";
import { FakeEventSource, FakePlane, MEASURED, OnScreenObserver, settle, tileIds } from "./album-fake-plane";

const VIEW = "22222222-2222-4222-8222-222222222222";
let sent: string[];

beforeEach(() => {
  const plane = new FakePlane();
  plane.addPhoto("mine", "2026-11-01T10:00:00.000Z");
  sent = [];
  signedFetch.mockImplementation((path: string, init?: RequestInit) => plane.signed(path, init));
  const page = plane.browserFetch({ runtimeConfig: {} });
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    sent.push(String(input));
    return page(input, init);
  });
  vi.stubGlobal("IntersectionObserver", OnScreenObserver);
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(MEASURED);
  for (const level of ["log", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("shows only the own library on a computer, also behind the address or the link of a view (PHOTOS-SHARE-120)", async () => {
  for (const address of ["/", `/?view=${VIEW}`, "/#view=c0de"]) {
    window.history.replaceState(null, "", address);
    takeViewCode();
    render(<App />);
    await settle();
    expect(tileIds(), address).toEqual(["mine"]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    });
    expect(screen.getByRole("menu").textContent, address).not.toMatch(/someone view|Other people/);
    cleanup();
  }
  expect(sent.filter((path) => path.includes("library-views"))).toEqual([]);
});
