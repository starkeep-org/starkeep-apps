/**
 * What the library routes ask the data server for: the changes since a value,
 * the two questions for an older data server, and the reads for a library longer
 * than one page.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/routes/photos/changes";
import { GET } from "../src/routes/photos/library";
import { authorizePhotosRoute } from "../src/lib/photos-route-server";

vi.mock("../src/lib/photos-route-server", () => ({
  authorizePhotosRoute: vi.fn(),
  withRefreshedSession: (response: Response) => response,
}));

const upstreamFetch = vi.fn();

beforeEach(() => {
  upstreamFetch.mockReset();
  upstreamFetch.mockResolvedValue(new Response(JSON.stringify({ records: [], hasMore: false })));
  (authorizePhotosRoute as ReturnType<typeof vi.fn>).mockResolvedValue({ fetch: upstreamFetch });
});

async function upstreamParams(query: string): Promise<URLSearchParams> {
  await GET(new Request(`http://localhost/api/photos/library?${query}`));
  const path = upstreamFetch.mock.calls[0]![0] as string;
  return new URLSearchParams(path.slice(path.indexOf("?") + 1));
}

describe("GET /api/photos/library", () => {
  it("asks for tombstones since the watermark, in sync order, with nothing hydrated", async () => {
    const params = await upstreamParams("updated_after=2026-10-21T00:00:00.000Z&deleted=only");
    expect(params.get("deleted")).toBe("only");
    expect(params.get("updated_after")).toBe("2026-10-21T00:00:00.000Z");
    expect(params.get("order")).toBe("updated_at.asc");
    expect(params.has("include")).toBe(false);
  });

  it("keeps the live delta free of tombstones", async () => {
    const params = await upstreamParams("updated_after=2026-10-21T00:00:00.000Z");
    expect(params.has("deleted")).toBe(false);
    expect(params.get("include")).toBe("metadata,labels");
  });

  it("continues a page from the caller's cursor, in the library's order", async () => {
    const params = await upstreamParams("cursor=abc%2F1");
    expect(params.get("page_token")).toBe("abc/1");
    expect(params.get("order")).toBe("captured_at.desc,created_at.desc");
  });

  it("asks for the photos in any album, with the labels that say which", async () => {
    const params = await upstreamParams("albums=only&cursor=abc");
    expect(params.get("label")).toBe("photos/album");
    expect(params.has("labelValue")).toBe(false);
    expect(params.get("include")).toBe("metadata,labels");
    expect(params.get("page_token")).toBe("abc");
  });

  it("asks for one photo as a page would carry it", async () => {
    const params = await upstreamParams("id=photo-1");
    expect(JSON.parse(params.get("where")!)).toEqual({ id: "photo-1" });
    expect(params.get("include")).toBe("metadata,labels");
  });

  it.each([
    ["knows no question about changes", 404],
    ["refuses the form of the question", 400],
  ])("asks for the newest change before the first page when the data server %s", async (_name, status) => {
    upstreamFetch
      .mockResolvedValueOnce(Response.json({ error: "no" }, { status }))
      .mockResolvedValueOnce(Response.json({ records: [{ id: "x", updated_at: "2026-12-01T10:00:00.000Z" }] }))
      .mockResolvedValueOnce(Response.json({ records: [{ id: "a" }], nextCursor: "next" }));
    const res = await GET(new Request("http://localhost/api/photos/library?newest_change=1"));
    expect(await res.json()).toMatchObject({
      records: [{ id: "a" }],
      nextCursor: "next",
      newestChange: "2026-12-01T10:00:00.000Z",
    });
    const orders = upstreamFetch.mock.calls.map(([path]) => new URL(path as string, "http://d").searchParams.get("order"));
    expect(orders).toEqual([null, '[{"col":"updated_at","dir":"desc"}]', "captured_at.desc,created_at.desc"]);
  });

  it("still answers the page when an older data server does not say the newest change", async () => {
    upstreamFetch
      .mockResolvedValueOnce(Response.json({ error: "Not found" }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ message: "Service Unavailable" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ records: [{ id: "a" }] }));
    const res = await GET(new Request("http://localhost/api/photos/library?newest_change=1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ records: [{ id: "a" }], newestChange: null });
  });

  it("asks where the changes start before the first page", async () => {
    upstreamFetch
      .mockResolvedValueOnce(Response.json({ records: [], deleted: [], hasMore: false, next: "v1" }))
      .mockResolvedValueOnce(Response.json({ records: [{ id: "a" }], nextCursor: "next" }));
    const res = await GET(new Request("http://localhost/api/photos/library?newest_change=1"));
    expect(await res.json()).toMatchObject({ records: [{ id: "a" }], nextCursor: "next", since: "v1" });
    const [path, init] = upstreamFetch.mock.calls[0]!;
    expect(path).toBe("/data/records/changes");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      since: null,
      limit: 500,
      include: ["metadata", "labels"],
      notLabel: "photos/derived",
    });
    expect(new URL(upstreamFetch.mock.calls[1]![0], "http://d").searchParams.get("order")).toBe(
      "captured_at.desc,created_at.desc",
    );
  });

  it("answers the page without a start when a busy cloud turns the question away", async () => {
    upstreamFetch
      .mockResolvedValueOnce(Response.json({ message: "Service Unavailable" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ records: [{ id: "a" }] }));
    const res = await GET(new Request("http://localhost/api/photos/library?newest_change=1"));
    const body = await res.json();
    expect(body).toMatchObject({ records: [{ id: "a" }] });
    expect(body).not.toHaveProperty("since");
    expect(body).not.toHaveProperty("newestChange");
  });

  it("reads the live library for any other value", async () => {
    const params = await upstreamParams("updated_after=2026-10-21T00:00:00.000Z&deleted=all");
    expect(params.has("deleted")).toBe(false);
  });
});

describe("POST /api/photos/library/changes", () => {
  const ask = (body: string) =>
    POST(new Request("http://localhost/api/photos/library/changes", { method: "POST", body }));

  it("asks for every change since the caller's value, and passes the answer on", async () => {
    const answer = { records: [{ id: "a" }], deleted: ["b"], hasMore: true, next: "v2" };
    upstreamFetch.mockResolvedValueOnce(Response.json(answer));
    const res = await ask(JSON.stringify({ since: "v1" }));
    expect(await res.json()).toMatchObject(answer);
    expect(upstreamFetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(upstreamFetch.mock.calls[0]![1].body)).toMatchObject({ since: "v1", limit: 500 });
  });

  it.each([400, 404, 503])("passes the data server's %i on", async (status) => {
    upstreamFetch.mockResolvedValueOnce(Response.json({ error: "no" }, { status }));
    expect((await ask(JSON.stringify({ since: "v1" }))).status).toBe(status);
  });

  // Null means "now", so an answer to it would hide every change until then.
  it.each(["", "{}", '{"since":null}'])("refuses a body without a value: %s", async (body) => {
    expect((await ask(body)).status).toBe(400);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });
});
