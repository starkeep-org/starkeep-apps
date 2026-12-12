// @vitest-environment jsdom
/**
 * A tile paints its blurred preview only once an answer says a file for the
 * photo can load. A blurred preview is a placeholder for a file that is
 * loading, and a photo whose files are all still on the phone has none
 * (PHOTOS-SHARE-065).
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
import { rgbaToThumbHash } from "thumbhash";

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
/** Whether the answer for `rec-1` says a file for it can load. */
let loadable = true;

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
            loadable,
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
  loadable = true;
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


/** A real ThumbHash, of a 4 × 3 grey picture. */
const THUMB_HASH = btoa(
  String.fromCharCode(...rgbaToThumbHash(4, 3, new Uint8Array(4 * 3 * 4).fill(128))),
);

const blurredPreview = () => document.querySelector('img[aria-hidden]');

/** Let the ThumbHash decoder's dynamic import settle. */
async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

const awaiting: RenditionChoice = { ideal: { longEdge: 1280, available: false, state: "awaiting-upload" } };

describe("the tile's blurred preview", () => {
  it("is not painted before an answer says a file can load", async () => {
    renderTile(appImage({ thumbHash: THUMB_HASH }));
    await settle();
    expect(blurredPreview()).toBeNull();
  });

  it("is painted while the tile's file loads", async () => {
    await show(appImage({ thumbHash: THUMB_HASH }), awaiting);
    await settle();
    expect(blurredPreview()).not.toBeNull();
  });

  it("is not painted, and nothing spins, for a photo with no file to load", async () => {
    loadable = false;
    await show(appImage({ thumbHash: THUMB_HASH }), awaiting);
    await settle();
    expect(blurredPreview()).toBeNull();
    expect(screen.queryByTestId("tile-loading-spinner")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("does not load a small original for a photo with no file to load", async () => {
    loadable = false;
    await show(appImage({ thumbHash: THUMB_HASH, sizeBytes: 100_000 }), awaiting);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("does not show \"Cannot be displayed\" on a HEIC photo whose previews are on their way", async () => {
    loadable = false;
    await show(appImage({ mimeType: "image/heic" }), {
      ideal: { longEdge: 1280, available: false, state: "undecodable-here" },
    });
    expect(screen.queryByText("Cannot be displayed")).toBeNull();
  });
});
