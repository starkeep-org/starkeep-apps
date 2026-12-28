/**
 * Photos' server half for views of another member's library (STA-461): which
 * address of the data server each route asks. A read that named the own library
 * by mistake would show the member's own photos as somebody else's.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const asked: Array<{ method: string; path: string; body: string | undefined }> = [];
let answer: () => Response;

vi.mock("../src/lib/photos-route-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/photos-route-server")>()),
  authorizePhotosRoute: async () => ({
    fetch: async (path: string, init?: { method?: string; body?: string }) => {
      asked.push({ method: init?.method ?? "GET", path: decodeURIComponent(path), body: init?.body });
      return answer();
    },
  }),
}));

import { app } from "../src/server-app";

const VIEW = "22222222-2222-4222-8222-222222222222";
const BASE = `/data/library-views/${VIEW}`;

function ask(method: string, path: string, body?: unknown): Promise<Response> {
  const init = body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } };
  return Promise.resolve(app.fetch(new Request(`http://photos.test${path}`, { method, ...init })));
}
const paths = () => asked.map(({ method, path }) => `${method} ${path}`);

beforeEach(() => {
  asked.length = 0;
  answer = () => Response.json({ records: [], deleted: [], hasMore: false, next: "v1", rows: [], page_token: null });
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("the reads of a view", () => {
  it("ask below the view's address, with no parameter that a view refuses", async () => {
    await ask("GET", `/api/library-views/${VIEW}/library?newest_change=1`);
    await ask("GET", `/api/library-views/${VIEW}/library?albums=only&cursor=c`);
    await ask("GET", `/api/library-views/${VIEW}/library?id=r1`);
    await ask("POST", `/api/library-views/${VIEW}/library/changes`, { since: "v0" });
    await ask("GET", `/api/library-views/${VIEW}/albums`);
    await ask("GET", `/api/library-views/${VIEW}/captions/r1`);
    const list = "limit=500&include=metadata,labels&notLabel=photos/derived";
    expect(paths()).toEqual([
      `POST ${BASE}/records/changes`,
      `GET ${BASE}/records?${list}&order=captured_at.desc,created_at.desc`,
      `GET ${BASE}/records?${list}&label=photos/album&page_token=c`,
      `GET ${BASE}/records?${list}&where={"id":"r1"}`,
      `POST ${BASE}/records/changes`,
      `GET ${BASE}/app-rows/albums?`,
      `GET ${BASE}/app-rows/image_enriched?record=r1`,
    ]);
    asked.length = 0;
    const request = { recordId: "r1", policyVersion: "p", requiredLongEdge: 400, targetLongEdge: 400 };
    await ask("POST", `/api/library-views/${VIEW}/renditions`, { requests: [request] });
    expect(paths()).toEqual([
      `GET ${BASE}/records?where={"id":{"in":["r1"]}}&limit=1&include=metadata,stand-in-urls&variant=photos/derived`,
    ]);
  });

  it("hand a page links that it renews before the cloud's hour ends, and own links for longer", async () => {
    const sizes = [
      { fidelity: 640, role: "smaller", record_id: "s1", type: "image/jpeg", placement: "here", url: "https://c/s1" },
    ];
    answer = () =>
      Response.json({
        records: [
          {
            id: "r1",
            type: "image/jpeg",
            metadata: { width: 3000, height: 2000 },
            stand_ins: { category: "image", fidelity: 3000, status: "archivable", top: 640, sizes },
          },
        ],
      });
    const minutesOf = async (path: string) => {
      const res = await ask("POST", path, {
        requests: [{ recordId: "r1", policyVersion: "p", requiredLongEdge: 400, targetLongEdge: 400 }],
      });
      const text = await res.text();
      const end = /"expires_at":"([^"]+)"/i.exec(text)?.[1] ?? /"expiresAt":"([^"]+)"/i.exec(text)?.[1];
      expect(end, text).toBeDefined();
      return (Date.parse(end!) - Date.now()) / 60_000;
    };
    const inView = await minutesOf(`/api/library-views/${VIEW}/renditions`);
    expect(inView).toBeGreaterThan(45);
    expect(inView).toBeLessThan(55);
    expect(await minutesOf("/api/photos/renditions")).toBeGreaterThan(120);
  });

  it("never ask the own library, whatever the id of the view looks like", async () => {
    for (const id of ["x", `${VIEW}%2f..`, `${VIEW}0`, "accept"]) {
      for (const read of ["library", "albums", "captions/r1"]) {
        const res = await ask("GET", `/api/library-views/${id}/${read}`);
        expect(res.status, `${id}/${read}`).toBe(404);
      }
    }
    expect(asked).toEqual([]);
  });

  it("refuse the check by time, which a view does not have", async () => {
    for (const query of ["updated_after=t", "updated_after=t&deleted=only"]) {
      expect((await ask("GET", `/api/library-views/${VIEW}/library?${query}`)).status).toBe(400);
    }
    expect(asked).toEqual([]);
  });

  it("tell the browser to keep no answer", async () => {
    const request = { recordId: "r1", policyVersion: "p", requiredLongEdge: 400, targetLongEdge: 400 };
    const answers = await Promise.all([
      ask("GET", `/api/library-views/${VIEW}/library`),
      ask("POST", `/api/library-views/${VIEW}/library/changes`, { since: "v0" }),
      ask("POST", `/api/library-views/${VIEW}/renditions`, { requests: [request] }),
      ask("GET", `/api/library-views/${VIEW}/albums`),
      ask("GET", `/api/library-views/${VIEW}/captions/r1`),
    ]);
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200, 200]);
    expect(answers.map((a) => a.headers.get("cache-control"))).toEqual(answers.map(() => "no-store"));
  });

  it("hand on the cloud's answer for a view that has ended", async () => {
    answer = () => Response.json({ error: "No such view", code: "NO_LIBRARY_VIEW" }, { status: 404 });
    for (const read of ["library", "albums", "captions/r1"]) {
      const res = await ask("GET", `/api/library-views/${VIEW}/${read}`);
      expect(res.status, read).toBe(404);
      expect(await res.json(), read).toMatchObject({ code: "NO_LIBRARY_VIEW" });
    }
  });
});

describe("the requests that manage views", () => {
  it("reach the data server, and no cache keeps an answer", async () => {
    answer = () => Response.json({ id: VIEW });
    const answers = [
      await ask("GET", "/api/library-views"),
      await ask("POST", "/api/library-views"),
      await ask("POST", "/api/library-views/accept", { code: "c0de", viewerId: "somebody" }),
      await ask("DELETE", `/api/library-views/${VIEW}`),
    ];
    expect(asked).toEqual([
      { method: "GET", path: "/data/library-views", body: undefined },
      { method: "POST", path: "/data/library-views", body: "{}" },
      // The code alone goes on.
      { method: "POST", path: "/data/library-views/accept", body: '{"code":"c0de"}' },
      { method: "DELETE", path: BASE, body: undefined },
    ]);
    for (const res of answers) expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("answer 400 for an accept without a code, and 404 for an id in another form", async () => {
    expect((await ask("POST", "/api/library-views/accept", {})).status).toBe(400);
    expect((await ask("DELETE", "/api/library-views/x")).status).toBe(404);
    expect(asked).toEqual([]);
  });
});
