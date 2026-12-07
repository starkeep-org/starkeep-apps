/**
 * The library route marks a record with no file the surface can load, asks
 * the cloud for presence to tell, and re-reads held-back records by id.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, MAX_IDS } from "../src/routes/photos/library";
import { authorizePhotosRoute } from "../src/lib/photos-route-server";

vi.mock("../src/lib/photos-route-server", () => ({
  authorizePhotosRoute: vi.fn(),
  withRefreshedSession: (response: Response) => response,
}));

const upstreamFetch = vi.fn();

const FILELESS = {
  id: "fileless",
  type: "image/jpeg",
  mime_type: "image/jpeg",
  availability: { state: "awaiting-upload" },
  stand_ins: {
    category: "image",
    fidelity: 4032,
    status: "archivable",
    top: 2560,
    sizes: [
      { fidelity: 640, role: "smaller", record_id: "s", type: "image/webp", size_bytes: 1, placement: "cloud", awaiting_upload: true },
    ],
  },
};
const UPLOADED = { ...FILELESS, id: "uploaded", availability: { state: "instant" } };

function respond(records: unknown[]) {
  return new Response(JSON.stringify({ records, hasMore: false }));
}

function upstreamParams(call: number): URLSearchParams {
  const path = upstreamFetch.mock.calls[call]![0] as string;
  return new URLSearchParams(path.slice(path.indexOf("?") + 1));
}

beforeEach(() => {
  upstreamFetch.mockReset();
  upstreamFetch.mockResolvedValue(respond([FILELESS, UPLOADED]));
  (authorizePhotosRoute as ReturnType<typeof vi.fn>).mockResolvedValue({ fetch: upstreamFetch });
  vi.stubEnv("STARKEEP_APP_CLIENT_MODE", "cloud");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/photos/library, which files can load", () => {
  it("asks the cloud for presence and marks a record with no uploaded file", async () => {
    const res = await GET(new Request("http://localhost/api/photos/library"));
    expect(upstreamParams(0).get("include")).toBe("metadata,labels,presence");
    const body = await res.json();
    expect(body.records.map((r: { id: string; loadable: boolean }) => [r.id, r.loadable])).toEqual([
      ["fileless", false],
      ["uploaded", true],
    ]);
  });

  it("lists without presence when an older data server refuses the include", async () => {
    upstreamFetch
      .mockResolvedValueOnce(new Response("unknown include", { status: 400 }))
      .mockResolvedValueOnce(respond([UPLOADED]));
    const res = await GET(new Request("http://localhost/api/photos/library"));
    expect(res.status).toBe(200);
    expect(upstreamParams(1).get("include")).toBe("metadata,labels");
    const body = await res.json();
    expect(body.records.map((r: { loadable: boolean }) => r.loadable)).toEqual([true]);
  });

  it.each([429, 503])(
    "passes a %i from a busy data server on, and does not drop presence",
    async (status) => {
      upstreamFetch.mockResolvedValueOnce(new Response("busy", { status }));
      const res = await GET(new Request("http://localhost/api/photos/library"));
      expect(res.status).toBe(status);
      expect(upstreamFetch).toHaveBeenCalledTimes(1);
    },
  );

  it("does not ask a computer's data server for presence", async () => {
    vi.stubEnv("STARKEEP_APP_CLIENT_MODE", "local");
    await GET(new Request("http://localhost/api/photos/library"));
    expect(upstreamParams(0).get("include")).toBe("metadata,labels");
  });

  it("re-reads held-back records by id", async () => {
    await GET(new Request("http://localhost/api/photos/library?ids=a,b"));
    const params = upstreamParams(0);
    expect(JSON.parse(params.get("where")!)).toEqual({ id: { in: ["a", "b"] } });
    expect(params.get("limit")).toBe("2");
    expect(params.has("updated_after")).toBe(false);
  });

  it("refuses more ids than one re-read takes", async () => {
    const ids = Array.from({ length: MAX_IDS + 1 }, (_, i) => `r${i}`).join(",");
    const res = await GET(new Request(`http://localhost/api/photos/library?ids=${ids}`));
    expect(res.status).toBe(400);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });
});
