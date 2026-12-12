// @vitest-environment jsdom
/**
 * What a tile paints, and what it asks for, given what the server said about
 * its renditions.
 *
 * These are the three outcomes the ideal-and-fallback shape exists to
 * distinguish, and they look identical to a tile holding only a resolved
 * variant: a rung that is here, a rung that is coming, and a rung that is never
 * coming from this node. Each needs different pixels and a different action.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import { render, screen, act, cleanup, fireEvent } from "@testing-library/react";
import { PhotoThumbnail } from "../src/photos-ui/components/grid/photo-thumbnail";
import { PhotoUrlProvider } from "../src/photos-ui/context/photo-url-context";
import { requestDerivation, resetDerivationRequests } from "../src/lib/on-demand-derivation";
import type { AppImage } from "../src/photos-lib";
import type { RenditionChoice } from "../src/photos-lib/rendition-resolution";
import { canonicalTarget, currentRenditionPolicies } from "../src/photos-lib/rendition-policy";
import { RenditionResolutionProvider } from "../src/photos-ui/context/rendition-resolution-context";
import { RETRY_START_MS } from "../src/lib/rendition-resolution-client";

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly observed: Element[] = [];
  disconnected = false;
  constructor(private readonly callback: IntersectionObserverCallback) {
    FakeIntersectionObserver.instances.push(this);
  }
  observe(el: Element): void {
    this.observed.push(el);
  }
  disconnect(): void {
    this.disconnected = true;
  }
  unobserve(): void {}
  intersect(isIntersecting: boolean): void {
    this.callback(
      this.observed.map((target) => ({ target, isIntersecting }) as IntersectionObserverEntry),
      this as unknown as IntersectionObserver,
    );
  }
}

// The tile measures its own box, multiplies by the device pixel ratio, and
// canonicalizes against the published policy — so the fixture has to answer the
// target that path arrives at rather than a literal. A 180 × 120 tile covering a
// 4000 × 3000 source at a ratio of 1 requires 180 px, and the still policy
// rounds that up to its bottom rung.
const POLICIES = currentRenditionPolicies();
const TARGET = canonicalTarget(POLICIES.still, 180);

/** What the resolution endpoint answers for `rec-1` in the current test. */
let decision: RenditionChoice | null = null;

function resolutionResponse() {
  return {
    policies: POLICIES,
    results: decision
      ? [
          {
            recordId: "rec-1",
            status: "resolved" as const,
            mediaKind: "still" as const,
            policyVersion: POLICIES.still.version,
            canonicalTargetLongEdge: TARGET,
            decision,
          },
        ]
      : [],
  };
}

function appImage(over: Partial<AppImage> = {}): AppImage {
  return {
    id: "rec-1",
    mimeType: "image/jpeg",
    objectStorageKey: "common-data/image/aa/hash",
    sizeBytes: 8 * 1024 * 1024,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    parentId: null,
    derivedKind: null,
    variants: {},
    thumbHash: null,
    width: 4000,
    height: 3000,
    exif: {
      capturedAt: null,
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
    originalFilename: "photo.jpg",
    effectiveDateTaken: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

/** Stands in for the original's own bytes, so a test can prove nothing asked. */
let getFullSizeSrc: Mock<(imageId: string) => string | null>;

function renderTile(image: AppImage) {
  return render(
    <RenditionResolutionProvider policies={POLICIES}>
      <PhotoUrlProvider getThumbnailSrc={() => null} getFullSizeSrc={getFullSizeSrc}>
        <PhotoThumbnail image={image} onSelect={() => {}} />
      </PhotoUrlProvider>
    </RenditionResolutionProvider>,
  );
}

/**
 * Render the tile, bring it into view, and let the batched resolution request
 * settle. The cache debounces before flushing, so a tile has no decision to
 * paint until that timer has run.
 */
async function show(image: AppImage, served: RenditionChoice | null = null) {
  decision = served;
  renderTile(image);
  act(() => FakeIntersectionObserver.instances[0]!.intersect(true));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

let fetchMock: Mock<(url: string, init?: RequestInit) => Promise<Response>>;

beforeEach(() => {
  FakeIntersectionObserver.instances = [];
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  resetDerivationRequests();
  decision = null;
  getFullSizeSrc = vi.fn(() => "https://signed/original");
  fetchMock = vi.fn(async (url: string) => {
    if (url.includes("starkeep-runtime-config")) {
      return new Response(JSON.stringify({ apiGatewayUrl: "https://gw.invalid", lambdaConcurrency: 10 }));
    }
    if (url.includes("/api/photos/renditions")) {
      return new Response(JSON.stringify(resolutionResponse()));
    }
    return new Response(JSON.stringify({ ok: true }));
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the ideal rung is available", () => {
  it("paints it and asks for nothing", async () => {
    await show(appImage(), {
      ideal: {
        longEdge: 1280,
        available: true,
        url: "https://renditions.invalid/1280",
        width: 1280,
        height: 960,
      },
    });
    expect((screen.getByRole("img") as HTMLImageElement).src).toBe(
      "https://renditions.invalid/1280",
    );
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/api/resize"))).toBe(false);
    // The original's own bytes are never fetched when a rendition exists —
    // that is the entire economic argument for the ladder.
    expect(getFullSizeSrc).not.toHaveBeenCalled();
  });
});

describe("the ideal rung is still deriving", () => {
  it("paints the fallback rather than nothing", async () => {
    await show(appImage(), {
      ideal: { longEdge: 1280, available: false, state: "pending" },
      fallback: {
        longEdge: 320,
        available: true,
        url: "https://renditions.invalid/320",
        width: 320,
        height: 240,
      },
    });
    expect((screen.getByRole("img") as HTMLImageElement).src).toBe(
      "https://renditions.invalid/320",
    );
  });

  it("asks the server to derive the rung it was told is missing", async () => {
    await show(appImage(), { ideal: { longEdge: 1280, available: false, state: "pending" } });
    // The scheduler resolves its budget from runtime config first, so the
    // request is one turn behind the render.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const resize = fetchMock.mock.calls.find(([u]) => String(u).includes("/api/resize"));
    expect(resize, "no derivation was requested").toBeTruthy();
    const body = JSON.parse((resize![1] as RequestInit).body as string) as {
      targetId: string;
      targetLongEdge: number;
    };
    expect(body.targetId).toBe("rec-1");
    // In pixels. Naming a size class here would put the ladder in the client.
    expect(body.targetLongEdge).toBe(1280);
  });

  it("does not ask twice for the same record and target", async () => {
    const image = appImage();
    const pending: RenditionChoice = {
      ideal: { longEdge: 1280, available: false, state: "pending" },
    };
    await show(image, pending);
    cleanup();
    FakeIntersectionObserver.instances = [];
    await show(image, pending);
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("/api/resize"))).toHaveLength(1);
  });

  it("allows the viewer to request a larger target after the grid target", async () => {
    requestDerivation("rec-1", 640);
    requestDerivation("rec-1", 2048);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const bodies = fetchMock.mock.calls
      .filter(([url]) => String(url).includes("/api/resize"))
      .map(([, init]) => JSON.parse((init as RequestInit).body as string).targetLongEdge);
    expect(bodies).toEqual([640, 2048]);
  });

  // The original was readable when the rung resolved and is not now, or never
  // was. That is "not now", so a later resolution may ask again; any other
  // failure stays unrepeated this session.
  it.each([
    { status: 409, body: { error: "source-awaiting-upload" }, asks: 2 },
    { status: 502, body: { error: "derivation failed" }, asks: 1 },
  ])("after a $status from the resize Lambda, asks $asks time(s) for the same rung", async ({ status, body, asks }) => {
    const resizeCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).includes("/api/resize"));
    const answerAll = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      String(url).includes("/api/resize")
        ? new Response(JSON.stringify(body), { status })
        : answerAll(url, init),
    );
    const settle = () => act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    requestDerivation("rec-1", 1280);
    await settle();
    requestDerivation("rec-1", 1280);
    await settle();
    expect(resizeCalls()).toHaveLength(asks);
  });
});

describe("the ideal rung is still on the phone", () => {
  const awaiting: RenditionChoice = {
    ideal: { longEdge: 1280, available: false, state: "awaiting-upload" },
    fallback: {
      longEdge: 320,
      available: true,
      url: "https://renditions.invalid/320",
      width: 320,
      height: 240,
    },
  };

  it("paints the fallback and asks for no derivation the cloud cannot do", async () => {
    await show(appImage(), awaiting);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect((screen.getByRole("img") as HTMLImageElement).src).toBe("https://renditions.invalid/320");
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/api/resize"))).toBe(false);
  });
});

describe("an image that fails to load", () => {
  const available: RenditionChoice = {
    ideal: {
      longEdge: 1280,
      available: true,
      url: "https://renditions.invalid/1280",
      width: 1280,
      height: 960,
    },
  };
  const resolutionCalls = () =>
    fetchMock.mock.calls.filter(([u]) => String(u).includes("/api/photos/renditions")).length;

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the placeholder and spinner, shows no broken image, and asks again", async () => {
    await show(appImage(), available);
    const asked = resolutionCalls();
    vi.useFakeTimers();

    fireEvent.error(screen.getByRole("img"));
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByTestId("tile-loading-spinner")).not.toBeNull();

    // The cache dropped the failed URL and asks again on its retry timer.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RETRY_START_MS + 20);
    });
    expect(resolutionCalls()).toBe(asked + 1);
    expect((screen.getByRole("img") as HTMLImageElement).src).toBe("https://renditions.invalid/1280");
  });

  // A small original with nothing in the cloud yet is served directly, and
  // that load fails. The decision is still waiting, so the cache keeps asking,
  // and the tile moves to the original's own URL once it is uploaded.
  it("recovers a small original served directly once its upload lands", async () => {
    // The cache arms its retry when the first answer lands, so the fake clock
    // has to be in place before then. It still advances with real time, so
    // `show` settles as usual.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show(appImage({ sizeBytes: 100_000 }), {
      ideal: { longEdge: 1280, available: false, state: "awaiting-upload" },
    });
    expect((screen.getByRole("img") as HTMLImageElement).src).toBe("https://signed/original");

    fireEvent.error(screen.getByRole("img"));
    expect(screen.queryByTestId("tile-loading-spinner")).not.toBeNull();

    decision = available;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RETRY_START_MS + 20);
    });
    expect((screen.getByRole("img") as HTMLImageElement).src).toBe("https://renditions.invalid/1280");
  });
});

describe("nothing here can derive it", () => {
  const undecodable = () => appImage({ mimeType: "image/heic" });
  const undecodableDecision: RenditionChoice = {
    ideal: { longEdge: 1280, available: false, state: "undecodable-here" },
  };

  it("says so, instead of showing a grey box forever", async () => {
    await show(undecodable(), undecodableDecision);
    expect(screen.getByText("Cannot be displayed")).toBeTruthy();
  });

  it("never asks for a derivation that would fail every time", async () => {
    await show(undecodable(), undecodableDecision);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/api/resize"))).toBe(false);
  });

  // Expected to fail until STA-202 is fixed: the explanation says that opening
  // Photos on the machine that holds the photo, or on the phone, will fix it.
  it.fails("explains on this computer why the photo cannot be shown, and promises no fix this computer will not make (PHOTOS-IMPORT-035)", async () => {
    const examples = [
      { mimeType: "image/heic", reason: /this computer cannot read HEIC photos/i },
      { mimeType: "image/nef", reason: /holds no picture that Photos can show/i },
    ];
    for (const { mimeType, reason } of examples) {
      await show(appImage({ mimeType }), undecodableDecision);
      fireEvent.click(screen.getByLabelText("Why can this photo not be displayed?"));
      const text = screen.getByRole("dialog").textContent ?? "";
      expect(text, mimeType).not.toMatch(/fix this automatically|machine that holds it|mobile app/i);
      expect(text, mimeType).toMatch(reason);
      expect(text, mimeType).toMatch(/photo itself is safe/i);
      cleanup();
      FakeIntersectionObserver.instances = [];
    }
  });
});

describe("nothing in cloud Photos can derive it", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  // Expected to fail until STA-202 is fixed: the explanation says that opening
  // Photos on the machine that holds the photo, or on the phone, will fix it,
  // although no machine holds a photo uploaded through cloud Photos.
  it.fails("explains that cloud Photos cannot read HEIC photos, and promises no fix that no device will make (PHOTOS-IMPORT-036)", async () => {
    vi.resetModules();
    vi.stubEnv("STARKEEP_FORCE_REMOTE", "true");
    const { PhotoThumbnail: CloudThumbnail } = await import("../src/photos-ui/components/grid/photo-thumbnail");
    const { PhotoUrlProvider: CloudUrls } = await import("../src/photos-ui/context/photo-url-context");
    const { RenditionResolutionProvider: CloudResolution } = await import(
      "../src/photos-ui/context/rendition-resolution-context"
    );
    decision = { ideal: { longEdge: 1280, available: false, state: "undecodable-here" } };
    render(
      <CloudResolution policies={POLICIES}>
        <CloudUrls getThumbnailSrc={() => null} getFullSizeSrc={getFullSizeSrc}>
          <CloudThumbnail image={appImage({ mimeType: "image/heic", originalFilename: "IMG_0042.HEIC" })} onSelect={() => {}} />
        </CloudUrls>
      </CloudResolution>,
    );
    act(() => FakeIntersectionObserver.instances[0]!.intersect(true));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(screen.getByText("Cannot be displayed")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Why can this photo not be displayed?"));
    const text = screen.getByRole("dialog").textContent ?? "";
    expect(text).not.toMatch(/fix this automatically|machine that holds it|mobile app/i);
    expect(text).toMatch(/cloud Photos cannot read HEIC photos/i);
    expect(text).toMatch(/photo itself is safe/i);
  });
});

describe("a preview the busy cloud could not make at first", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Expected to fail until STA-201 is fixed: the tile keeps its spinner until
  // the member reloads the page.
  it.fails("fills in once the deployment has room, without a reload (PHOTOS-IMPORT-032)", async () => {
    const ready: RenditionChoice = {
      ideal: {
        longEdge: 1280,
        available: true,
        url: "https://renditions.invalid/1280",
        width: 1280,
        height: 960,
      },
    };
    let resizes = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("starkeep-runtime-config")) {
        return new Response(JSON.stringify({ apiGatewayUrl: "https://gw.invalid", lambdaConcurrency: 10 }));
      }
      if (url.includes("/api/resize")) {
        resizes++;
        // The first request finds the deployment busy; every later one has room
        // and makes the preview.
        if (resizes === 1) return new Response(JSON.stringify({ message: "Service Unavailable" }), { status: 503 });
        decision = ready;
        return new Response(JSON.stringify({ ok: true }));
      }
      if (url.includes("/api/photos/renditions")) {
        return new Response(JSON.stringify(resolutionResponse()));
      }
      return new Response(JSON.stringify({ ok: true }));
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show(appImage(), { ideal: { longEdge: 1280, available: false, state: "pending" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    });
    expect(resizes, "the preview was asked for only once").toBeGreaterThan(1);
    expect((screen.getByRole("img") as HTMLImageElement).src).toBe("https://renditions.invalid/1280");
  });
});

describe("the loading spinner", () => {
  const spinner = () => screen.queryByTestId("tile-loading-spinner");
  const available: RenditionChoice = {
    ideal: {
      longEdge: 1280,
      available: true,
      url: "https://renditions.invalid/1280",
      width: 1280,
      height: 960,
    },
  };

  it("spins while the rendition's bytes load, and stops once they have", async () => {
    await show(appImage({ thumbHash: null }), available);
    expect(spinner()).not.toBeNull();

    fireEvent.load(screen.getByRole("img"));
    expect(spinner()).toBeNull();
  });

  it("spins over the placeholder while the only rung awaits its upload", async () => {
    await show(appImage(), { ideal: { longEdge: 1280, available: false, state: "awaiting-upload" } });
    expect(spinner()).not.toBeNull();
  });

  it("spins over the placeholder while the only rung is still deriving", async () => {
    await show(appImage(), { ideal: { longEdge: 1280, available: false, state: "pending" } });
    expect(spinner()).not.toBeNull();
  });

  it("does not spin on a tile nothing is coming for", async () => {
    await show(appImage({ mimeType: "image/heic" }), {
      ideal: { longEdge: 1280, available: false, state: "undecodable-here" },
    });
    expect(spinner()).toBeNull();
  });
});
