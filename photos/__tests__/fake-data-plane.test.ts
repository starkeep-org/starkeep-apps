// @vitest-environment jsdom
/**
 * The album tests' fake data plane fails a test that reaches a request it
 * does not model, on both ways in (STA-399, R1), and every write it models
 * has a conformance case (R4).
 */
import { describe, expect, it } from "vitest";
import { FakePlane } from "./album-fake-plane";
import { CASES } from "./data-plane-cases";
import { FakeDataPlane, WRITE_ROUTES } from "./fake-data-plane";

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
