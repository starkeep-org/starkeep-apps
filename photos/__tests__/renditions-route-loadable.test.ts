/**
 * The renditions batch says, per photo, whether a file this surface can load
 * exists. The grid leaves a photo out while its answer says none does
 * (PHOTOS-SHARE-065, PHOTOS-SHARE-066, PHOTOS-MOBSYNC-026).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/routes/photos/renditions";
import { currentRenditionPolicies } from "../src/photos-lib/rendition-policy";
import { authorizePhotosRoute } from "../src/lib/photos-route-server";

vi.mock("../src/lib/photos-route-server", () => ({
  authorizePhotosRoute: vi.fn(),
  withRefreshedSession: (response: Response) => response,
}));

const upstreamFetch = vi.fn();

type Size = Record<string, unknown>;

function record(id: string, over: { mime?: string; availability?: string; sizes?: Size[] } = {}) {
  const mime = over.mime ?? "image/jpeg";
  return {
    id,
    type: mime,
    mime_type: mime,
    metadata: { width: 4032, height: 3024 },
    size_bytes: 3_000_000,
    availability: { state: over.availability ?? "instant" },
    stand_ins: {
      category: "image",
      fidelity: 4032,
      status: "archivable",
      top: 2560,
      sizes: over.sizes ?? [],
    },
  };
}

function size(fidelity: number, over: Size = {}): Size {
  return {
    fidelity,
    role: "smaller",
    record_id: `${fidelity}-rec`,
    type: "image/webp",
    size_bytes: 1000,
    placement: "cloud",
    ...over,
  };
}

async function loadableOf(records: unknown[]): Promise<Record<string, boolean>> {
  upstreamFetch.mockResolvedValue(new Response(JSON.stringify({ records }), { status: 200 }));
  const policy = currentRenditionPolicies().still;
  const response = await POST({
    json: async () => ({
      requests: (records as Array<{ id: string }>).map((r) => ({
        recordId: r.id,
        policyVersion: policy.version,
        requiredLongEdge: 300,
        targetLongEdge: 300,
      })),
    }),
  } as never);
  expect(response.status).toBe(200);
  const body = (await response.json()) as { results: Array<{ recordId: string; loadable: boolean }> };
  return Object.fromEntries(body.results.map((r) => [r.recordId, r.loadable]));
}

beforeEach(() => {
  upstreamFetch.mockReset();
  (authorizePhotosRoute as ReturnType<typeof vi.fn>).mockResolvedValue({ fetch: upstreamFetch });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/photos/renditions in the cloud, which photos have a file to load", () => {
  beforeEach(() => vi.stubEnv("STARKEEP_APP_CLIENT_MODE", "cloud"));

  it("says a photo whose original and sizes all await upload has no file", async () => {
    expect(
      await loadableOf([
        record("fileless", {
          availability: "awaiting-upload",
          sizes: [size(640, { awaiting_upload: true }), size(4032, { role: "original", awaiting_upload: true })],
        }),
      ]),
    ).toEqual({ fileless: false });
  });

  it("says a photo with one uploaded size has a file, while its larger size awaits upload", async () => {
    expect(
      await loadableOf([
        record("half", {
          availability: "awaiting-upload",
          sizes: [size(320, { url: "https://cdn.invalid/320" }), size(1280, { awaiting_upload: true })],
        }),
      ]),
    ).toEqual({ half: true });
  });

  it("says a photo with an uploaded original has a file", async () => {
    expect(await loadableOf([record("original")])).toEqual({ original: true });
  });

  it("says a HEIC photo has no file while its previews await upload", async () => {
    expect(
      await loadableOf([
        record("heic", { mime: "image/heic", sizes: [size(640, { awaiting_upload: true })] }),
      ]),
    ).toEqual({ heic: false });
  });

  it("says a HEIC photo with no preview on its way has a file, which shows as \"Cannot be displayed\"", async () => {
    expect(await loadableOf([record("heic-alone", { mime: "image/heic" })])).toEqual({ "heic-alone": true });
  });
});

describe("POST /api/photos/renditions on the computer, which photos have a file to load", () => {
  beforeEach(() => vi.stubEnv("STARKEEP_APP_CLIENT_MODE", "local"));

  it("says a photo whose original and sizes are on another device has no file", async () => {
    expect(
      await loadableOf([record("elsewhere", { availability: "absent", sizes: [size(640, { placement: "cloud" })] })]),
    ).toEqual({ elsewhere: false });
  });

  it("says a photo with a size on this computer has a file", async () => {
    expect(
      await loadableOf([record("here", { availability: "absent", sizes: [size(640, { placement: "here" })] })]),
    ).toEqual({ here: true });
  });
});
