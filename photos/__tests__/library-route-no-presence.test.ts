/**
 * The library list reads records as the data server keeps them. Whether a
 * photo has a file to show is answered per tile by the renditions batch
 * (PHOTOS-SHARE-065), so the list asks the cloud for no presence check.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../src/routes/photos/library";
import { authorizePhotosRoute } from "../src/lib/photos-route-server";

vi.mock("../src/lib/photos-route-server", () => ({
  authorizePhotosRoute: vi.fn(),
  withRefreshedSession: (response: Response) => response,
}));

const upstreamFetch = vi.fn();

const RECORD = {
  id: "rec",
  type: "image/jpeg",
  mime_type: "image/jpeg",
  availability: { state: "awaiting-upload" },
};

beforeEach(() => {
  upstreamFetch.mockReset();
  upstreamFetch.mockResolvedValue(new Response(JSON.stringify({ records: [RECORD], hasMore: false })));
  (authorizePhotosRoute as ReturnType<typeof vi.fn>).mockResolvedValue({ fetch: upstreamFetch });
  vi.stubEnv("STARKEEP_APP_CLIENT_MODE", "cloud");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/photos/library in the cloud", () => {
  it("lists the library without a presence check, and lists a photo whose files are on their way", async () => {
    const res = await GET(new Request("http://localhost/api/photos/library"));
    expect(upstreamFetch).toHaveBeenCalledTimes(1);
    const path = upstreamFetch.mock.calls[0]![0] as string;
    expect(new URLSearchParams(path.slice(path.indexOf("?") + 1)).get("include")).toBe("metadata,labels");
    const body = await res.json();
    expect(body.records).toEqual([RECORD]);
  });

  it("passes a refused list through once", async () => {
    upstreamFetch.mockResolvedValue(new Response(JSON.stringify({ error: "bad" }), { status: 400 }));
    const res = await GET(new Request("http://localhost/api/photos/library"));
    expect(res.status).toBe(400);
    expect(upstreamFetch).toHaveBeenCalledTimes(1);
  });
});
