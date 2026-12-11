// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";

/**
 * The sign-in page recovers a session the browser still holds.
 *
 * `sk_session` outlives `sk_token` by weeks, so about an hour after its last
 * page load every signed-in browser presents a live session and no token. The
 * gateway authorizer and the CloudFront redirect in front of it both read the
 * token, so that browser is sent here — signed in, holding the credential that
 * would prove it, and looking at a password field. `/api/session/refresh` is
 * public at the gateway precisely so this page can spend that credential.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Loaded {
  SignInPage: () => React.ReactElement;
}

async function loadPage(opts: { cloud: boolean }): Promise<Loaded> {
  vi.resetModules();
  vi.stubEnv("STARKEEP_FORCE_REMOTE", opts.cloud ? "true" : "");
  vi.stubEnv("STARKEEP_APP_BASE_PATH", opts.cloud ? "/apps/photos" : "");
  const mod = await import("../src/SignInPage");
  return { SignInPage: mod.SignInPage };
}

/** The navigation the page performs on a successful restore. */
function captureNavigation(): { replaced: string[]; assigned: string[] } {
  const replaced: string[] = [];
  const assigned: string[] = [];
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      replace: (url: string) => replaced.push(url),
      assign: (url: string) => assigned.push(url),
    },
  });
  return { replaced, assigned };
}

function fetchReturning(status: number, body: unknown): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

async function mount(SignInPage: () => React.ReactElement): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  await act(async () => {
    createRoot(container).render(<SignInPage />);
  });
  return container;
}

function signInButton(container: HTMLElement): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find((b) => b.textContent === "Sign in");
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("in the cloud build", () => {
  it("spends the session cookie on a fresh token instead of asking for a password", async () => {
    const nav = captureNavigation();
    const fetchMock = fetchReturning(200, { signedIn: true, email: "person@example.com" });
    const { SignInPage } = await loadPage({ cloud: true });

    await mount(SignInPage);

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    // withBasePath, or the request leaves the app's mount entirely and 404s.
    expect(url).toBe("/apps/photos/api/session/refresh");
    expect((init as RequestInit).method).toBe("POST");
    expect(nav.replaced).toEqual(["/apps/photos"]);
  });

  it("shows the sign-in button when there is no session to restore", async () => {
    const nav = captureNavigation();
    fetchReturning(401, { error: "Not authenticated" });
    const { SignInPage } = await loadPage({ cloud: true });

    const container = await mount(SignInPage);

    expect(nav.replaced).toEqual([]);
    expect(signInButton(container)).toBeTruthy();
  });

  it("shows the button and no status line while the refresh is in flight", async () => {
    captureNavigation();
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    const { SignInPage } = await loadPage({ cloud: true });

    const container = await mount(SignInPage);

    expect(signInButton(container)).toBeTruthy();
    expect(container.textContent).not.toMatch(/checking/i);
  });

  it("shows the sign-in button when the refresh call cannot complete", async () => {
    // A network blip is not evidence of being signed out, and a page stuck on
    // "checking" would be a dead end of its own.
    const nav = captureNavigation();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const { SignInPage } = await loadPage({ cloud: true });

    const container = await mount(SignInPage);

    expect(nav.replaced).toEqual([]);
    expect(signInButton(container)).toBeTruthy();
  });

  it("sends the browser to the platform's sign-in page, never asking for a password itself", async () => {
    const nav = captureNavigation();
    fetchReturning(401, { error: "Not authenticated" });
    const { SignInPage } = await loadPage({ cloud: true });

    const container = await mount(SignInPage);
    expect(container.querySelectorAll("input")).toHaveLength(0);
    await act(async () => signInButton(container)!.click());

    // At the origin root, outside the app's mount: the platform's route, not
    // the app's. It returns to the app root.
    expect(nav.assigned).toEqual(["/auth/start?app=photos&return=%2Fapps%2Fphotos%2F"]);
  });

  it("bounces once, not forever", async () => {
    // If the app root sends the browser straight back here, refreshing again
    // would succeed again and bounce again. The second visit shows the button.
    const first = captureNavigation();
    fetchReturning(200, { signedIn: true });
    const { SignInPage } = await loadPage({ cloud: true });
    await mount(SignInPage);
    expect(first.replaced).toEqual(["/apps/photos"]);

    document.body.innerHTML = "";
    const second = captureNavigation();
    const fetchMock = fetchReturning(200, { signedIn: true });
    await mount(SignInPage);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(second.replaced).toEqual([]);
  });
});

describe("in the local build", () => {
  it("asks for nothing — there is no user pool and no gateway", async () => {
    const nav = captureNavigation();
    const fetchMock = fetchReturning(503, { error: "no pool" });
    const { SignInPage } = await loadPage({ cloud: false });

    const container = await mount(SignInPage);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(nav.replaced).toEqual([]);
    expect(signInButton(container)).toBeTruthy();
  });
});

describe("a signed-out member who follows a link to a photo", () => {
  /**
   * The browser's address bar: where the member is, and every navigation the
   * page makes, which moves the address as a browser would.
   */
  function addressAt(start: string): { current: () => URL; visits: string[] } {
    let url = new URL(start, "https://photos.test");
    const visits: string[] = [];
    const go = (next: string) => {
      url = new URL(next, url);
      visits.push(url.pathname + url.search + url.hash);
    };
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        get href() { return url.href; },
        get origin() { return url.origin; },
        get pathname() { return url.pathname; },
        get search() { return url.search; },
        get hash() { return url.hash; },
        replace: go,
        assign: go,
      },
    });
    return { current: () => url, visits };
  }

  // STA-207: the gate sends the member to the sign-in page without the photo's
  // address, and the sign-in returns to the app root, so the member lands on
  // the grid.
  it.fails("opens that photo after signing in (PHOTOS-LIB-002)", async () => {
    vi.resetModules();
    vi.stubEnv("STARKEEP_FORCE_REMOTE", "true");
    vi.stubEnv("STARKEEP_APP_BASE_PATH", "/apps/photos");
    const { photoPath } = await import("../src/lib/photo-route");
    const { AuthGate } = await import("../src/lib/AuthGate");
    const { SignInPage } = await import("../src/SignInPage");
    const saved = photoPath("beach");
    const address = addressAt(saved);
    // No session: the session probe and the refresh both say so.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).endsWith("/api/session/refresh")
          ? new Response(JSON.stringify({ error: "Not authenticated" }), { status: 401 })
          : new Response(JSON.stringify({ signedIn: false }), { status: 200 }),
      ),
    );

    // The saved address loads Photos, which finds no session.
    const gate = document.createElement("div");
    document.body.appendChild(gate);
    await act(async () => {
      createRoot(gate).render(<AuthGate><div>library</div></AuthGate>);
    });
    expect(address.current().pathname).toBe("/apps/photos/sign-in");

    // "Sign in to Photos", then "Sign in".
    document.body.innerHTML = "";
    const container = await mount(SignInPage);
    expect(container.textContent).toContain("Sign in to Photos");
    await act(async () => signInButton(container)!.click());

    // The platform's sign-in, faked: the managed login page signs the member
    // in, and the platform's callback returns the browser to `return`.
    const start = address.current();
    expect(start.pathname).toBe("/auth/start");
    const back = start.searchParams.get("return");
    expect(back).toBe(saved);
  });
});
