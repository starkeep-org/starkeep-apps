// @vitest-environment jsdom
/**
 * The album tests' fake data plane fails a test that reaches a request it
 * does not model, on both ways in (STA-399, R1), every write it models has
 * a conformance case (R4), and a test can break off a public-link answer
 * after the cloud carried out the request (R5).
 */
import { describe, expect, it, vi } from "vitest";
import { FakePlane } from "./album-fake-plane";
import { CASES } from "./data-plane-cases";
import { FakeDataPlane, WRITE_ROUTES } from "./fake-data-plane";

const signedFetch = vi.fn();

vi.mock("@starkeep/app-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@starkeep/app-client")>();
  return {
    ...actual,
    loadAppCredentials: async () => ({ appId: "photos", hmacSecret: "s", dataServerUrl: "http://data.test" }),
    signedFetch: (...args: unknown[]) => signedFetch(...args),
  };
});

const BEACH = "b".repeat(32);

/** A plane whose public-link routes reach its own fake cloud. */
function planeWithCloud(): FakePlane {
  const plane = new FakePlane();
  signedFetch.mockReset();
  signedFetch.mockImplementation((_creds: unknown, path: string, init?: RequestInit) => plane.signed(path, init));
  return plane;
}

/** Read a body chunk by chunk: the bytes that arrived, and how the read ended. */
async function readAll(answer: Response): Promise<{ text: string; failure: unknown }> {
  const reader = answer.body!.getReader();
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { text: new TextDecoder().decode(Buffer.concat(chunks)), failure: null };
      chunks.push(value);
    }
  } catch (failure) {
    return { text: new TextDecoder().decode(Buffer.concat(chunks)), failure };
  }
}

const createBeachLink = (fetch: ReturnType<FakePlane["browserFetch"]>) =>
  fetch("/api/public-links", {
    method: "POST",
    body: JSON.stringify({ albumId: BEACH, title: "Beach", lifetime: "30d" }),
  });

describe("a request the fake data plane does not model", () => {
  it("answers 501 with the method and the path on the browser's path, and records the request", async () => {
    const plane = new FakePlane();
    const fetch = plane.browserFetch({ runtimeConfig: {} });

    const answer = await fetch("/api/local-data/data/records/r1/versions", { method: "PUT", body: "{}" });

    expect(answer.status).toBe(501);
    expect(await answer.json()).toEqual({
      error: "UnmodelledRoute",
      detail: "the fake data plane has no PUT /data/records/r1/versions",
    });
    expect(plane.unmodelled).toEqual(["PUT /data/records/r1/versions"]);
  });

  it("answers 501 with the method and the path on the signed path, and records the request", async () => {
    const plane = new FakePlane();

    const answer = await plane.signed("/data/records/r1/versions", { method: "PUT", body: "{}" });

    expect(answer.status).toBe(501);
    expect(await answer.json()).toEqual({
      error: "UnmodelledRoute",
      detail: "the fake data plane has no PUT /data/records/r1/versions",
    });
    expect(plane.unmodelled).toEqual(["PUT /data/records/r1/versions"]);
  });

  it("answers 501 for a page route the fake does not run, and records the request", async () => {
    const plane = new FakePlane();
    const fetch = plane.browserFetch({ runtimeConfig: {} });

    const answer = await fetch("/api/nothing-here");

    expect(answer.status).toBe(501);
    expect(plane.unmodelled).toEqual(["GET /api/nothing-here"]);
  });
});

describe("the file URLs the page asks for", () => {
  it("answers a URL per known record and leaves an unknown one out, as the data server does", async () => {
    const plane = new FakePlane();
    plane.addRecord("r1");
    const fetch = plane.browserFetch({ runtimeConfig: {} });

    const answer = await fetch("/api/local-data/data/records/file-urls", {
      method: "POST",
      body: JSON.stringify({ ids: ["r1", "gone"] }),
    });

    expect(answer.status).toBe(200);
    const { urls } = (await answer.json()) as { urls: Record<string, { url: string }> };
    expect(Object.keys(urls)).toEqual(["r1"]);
    expect(urls.r1!.url).toMatch(/^https:\/\/files\.test\//);
    expect(plane.unmodelled).toEqual([]);
  });
});

describe("the conformance cases", () => {
  it("cover every write route of the fake data plane", () => {
    const covered = new Set(CASES.flatMap((c) => c.routes));
    expect(WRITE_ROUTES.filter((route) => !covered.has(route))).toEqual([]);
  });

  it("name only routes the fake data plane has", () => {
    const named = [...new Set(CASES.flatMap((c) => c.routes))];
    expect(named.filter((route) => !WRITE_ROUTES.includes(route))).toEqual([]);
  });

  it.each(CASES.map((c) => [c.name, c] as const))("hold on the fake, with modelled requests only: %s", async (_name, c) => {
    const plane = new FakeDataPlane();
    expect(await c.run(plane, "tier-1")).toMatchObject(c.intended("tier-1"));
    expect(plane.unmodelled).toEqual([]);
  });
});

describe("a public-link answer that breaks off", () => {
  it("carries out the change in the cloud, and the body fails after its first bytes", async () => {
    const plane = planeWithCloud();
    plane.cloud = "cut";
    const fetch = plane.browserFetch({ runtimeConfig: {} });

    const answer = await createBeachLink(fetch);

    expect(answer.status).toBe(201);
    expect(plane.linkTo(BEACH)).toBeDefined();
    const { text, failure } = await readAll(answer);
    expect(text.length).toBeGreaterThan(0);
    expect(text.startsWith('{"link":')).toBe(true);
    expect(failure).toBeInstanceOf(TypeError);
    expect(plane.unmodelled).toEqual([]);
  });

  it("breaks off every public-link answer while the state lasts", async () => {
    const plane = planeWithCloud();
    plane.cloud = "cut";
    const fetch = plane.browserFetch({ runtimeConfig: {} });

    for (let i = 0; i < 2; i++) {
      await expect((await fetch("/api/public-links")).json()).rejects.toBeInstanceOf(TypeError);
    }
  });

  it("breaks off only the next answer to the named method when a test cuts one", async () => {
    const plane = planeWithCloud();
    const fetch = plane.browserFetch({ runtimeConfig: {} });
    plane.cutNextAnswer("GET");

    const created = await createBeachLink(fetch);
    await expect(created.json()).resolves.toHaveProperty("link");
    await expect((await fetch("/api/public-links")).json()).rejects.toBeInstanceOf(TypeError);
    const whole = (await (await fetch("/api/public-links")).json()) as { links: unknown[] };
    expect(whole.links).toHaveLength(1);
    expect(plane.pendingCuts).toBe(0);
  });

  it("waits with a one-shot break until its condition holds", async () => {
    const plane = planeWithCloud();
    const fetch = plane.browserFetch({ runtimeConfig: {} });
    plane.cutNextAnswer("GET", () => plane.linkTo(BEACH) !== undefined);

    await expect((await fetch("/api/public-links")).json()).resolves.toHaveProperty("links");
    expect(plane.pendingCuts).toBe(1);
    await createBeachLink(fetch);
    await expect((await fetch("/api/public-links")).json()).rejects.toBeInstanceOf(TypeError);
    expect(plane.pendingCuts).toBe(0);
  });

  it("keeps a one-shot break for the change the test means when the cloud refuses a request first", async () => {
    const plane = planeWithCloud();
    const fetch = plane.browserFetch({ runtimeConfig: {} });
    const link = plane.addAlbumLink(BEACH, "Beach");
    plane.cutNextAnswer("DELETE");

    const refused = await fetch("/api/public-links/00000000-0000-0000-0000-999999999999", { method: "DELETE" });
    expect(refused.ok).toBe(false);
    await expect(refused.json()).resolves.toBeDefined();
    expect(plane.pendingCuts).toBe(1);
    const stopped = await fetch(`/api/public-links/${link.id}`, { method: "DELETE" });
    await expect(stopped.json()).rejects.toBeInstanceOf(TypeError);
    expect(plane.linkTo(BEACH)).toBeUndefined();
    expect(plane.pendingCuts).toBe(0);
  });
});
