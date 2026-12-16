/**
 * A fake data plane and network for the album tests that render the whole
 * Photos page.
 *
 * The page, its data client and Photos' own album, public-link and library
 * routes all run for real. The browser's `fetch` reaches those routes in
 * process, and the routes' signed calls (`signedFetch`, which each test file
 * mocks) reach {@link FakePlane}, which keeps records, album labels and the
 * cloud's public links in memory. Photos' private tables are the platform's own
 * code over a real database (`photos-tables.ts`). The record plane, which
 * serves the signed calls and the browser's `/api/local-data` requests alike,
 * lives in `fake-data-plane.ts` with its rules and its conformance suite. This
 * file adds the cloud's public links, as the local data server passes them on:
 *
 * - On a computer, public links live in the cloud. The local data server
 *   answers 503 "Cloud is not configured …" on a computer that never joined a
 *   cloud, and 502 "cloud request failed …" while the cloud cannot be reached.
 *   It passes the cloud's own answers through, so a busy cloud shows as the
 *   gateway's 503, which carries no `error`.
 */
import React from "react";
import { act, render } from "@testing-library/react";
import { afterAll, afterEach, expect } from "vitest";
import { PhotosAppInner } from "../app";
import { PhotoProvider, RenditionResolutionProvider, usePhotoContext } from "../src/photos-ui";
import { CoverImageProvider } from "../src/lib/CoverImage";
import * as albumRoutes from "../src/routes/albums";
import * as publicLinkRoutes from "../src/routes/public-links";
import * as libraryRoute from "../src/routes/photos/library";
import * as coverRoute from "../src/routes/photos/cover";
import { PhotosTables } from "./photos-tables";
import { canonicalTarget, currentRenditionPolicies } from "../src/photos-lib/rendition-policy";
import { FakeDataPlane, type FakeRecord } from "./fake-data-plane";

export { LABEL_CAP_DETAIL, sha256, type FakeRecord } from "./fake-data-plane";

const POLICIES = currentRenditionPolicies();

export interface FakeShare {
  id: string;
  linkToken: string;
  source: { kind: "label"; key: string; value: string } | { kind: "record"; recordId: string };
  title: string;
  createdAtMs: number;
  expiresAtMs: number | null;
}

/**
 * Whether this computer reaches the cloud: Photos in the cloud always does. A
 * busy one turns requests away. Under `"cut"`, the cloud carries out every
 * public-link request, and the connection drops after part of each answer
 * reached the browser.
 */
export type CloudState = "never-joined" | "offline" | "busy" | "online" | "cut";

/** One album as its row holds it. */
export interface AlbumRow {
  readonly title: unknown;
  readonly coverRecordId: unknown;
  readonly deleted: boolean;
}

/** SQLite keeps a boolean as 0 or 1. */
function albumRow(row: Record<string, unknown>): AlbumRow {
  return { title: row.title, coverRecordId: row.cover_record_id, deleted: row.deleted === 1 };
}

let shareSeq = 0;
let albumSeq = 0;

/**
 * An album id unique to the run, as Photos makes one: 32 hex digits that start
 * with `prefix`. A page from an earlier test can still run its background link
 * work, such as the last try to stop a deleted album's link, and its requests
 * reach the test that runs now. A fresh id per test keeps that work away from
 * the albums of the test that runs now.
 */
export function freshAlbumId(prefix: string): string {
  return `${prefix.repeat(24)}${(++albumSeq).toString(16).padStart(8, "0")}`;
}

export class FakePlane {
  /** The local data server's record plane, behind both the signed path and the browser's. */
  readonly data = new FakeDataPlane();
  readonly tables = new PhotosTables();
  readonly shares: FakeShare[] = [];
  /** Shares stopped through the platform, by id. */
  readonly stopped: string[] = [];
  cloud: CloudState = "online";
  mayPublish = true;
  /** The next public-link answers that break off, once each. */
  private readonly cutNext: Array<{ method: string; onlyWhen: () => boolean }> = [];

  get records(): Map<string, FakeRecord> {
    return this.data.records;
  }

  /** Records whose bytes "Add Photo" registered again, by id. */
  get repeatedAdds(): readonly string[] {
    return this.data.repeatedAdds;
  }

  /** The requests that neither the record plane nor the page's routes model, as `METHOD /path`. */
  get unmodelled(): readonly string[] {
    return this.data.unmodelled;
  }

  addRecord(id: string, albums: readonly string[] = [], fileName = `${id}.jpg`): FakeRecord {
    return this.data.addRecord(id, albums, fileName);
  }

  /**
   * Break off only the next answer to a public-link request with `method`:
   * the cloud carries out the request, and the connection drops after part of
   * the answer reached the browser. Later answers, and answers that refuse
   * the request, arrive whole. With
   * `onlyWhen`, the break waits for the first such answer at which `onlyWhen`
   * holds, such as the first read after the cloud holds a link.
   */
  cutNextAnswer(method: string, onlyWhen: () => boolean = () => true): void {
    this.cutNext.push({ method: method.toUpperCase(), onlyWhen });
  }

  /** The one-shot breaks that no answer has used yet. */
  get pendingCuts(): number {
    return this.cutNext.length;
  }

  /**
   * Whether the answer to this public-link request breaks off, using up a
   * one-shot break. A one-shot break waits for an answer that carried out the
   * request, so a refused request, such as a stop of a link that is gone,
   * leaves it for the change the test means.
   */
  private breaksOff(method: string, ok: boolean): boolean {
    if (this.cloud === "cut") return true;
    if (!ok) return false;
    const index = this.cutNext.findIndex((cut) => cut.method === method && cut.onlyWhen());
    if (index < 0) return false;
    this.cutNext.splice(index, 1);
    return true;
  }

  addAlbum(id: string, title: string, createdAtMs = 1): void {
    const row = { album_id: id, title, cover_record_id: null, created_at_ms: createdAtMs, deleted: false };
    this.tables.put("albums", row);
  }

  /** The rows of the `albums` table, by album id. */
  get albums(): ReadonlyMap<string, AlbumRow> {
    return new Map(this.tables.rows("albums").map((row) => [String(row.album_id), albumRow(row)]));
  }

  addAlbumLink(albumId: string, title: string): FakeShare {
    const share: FakeShare = {
      id: `00000000-0000-0000-0000-${String(++shareSeq).padStart(12, "0")}`,
      linkToken: `tok${shareSeq}`.padEnd(22, "x"),
      source: { kind: "label", key: "album", value: albumId },
      title,
      createdAtMs: 1,
      expiresAtMs: null,
    };
    this.shares.push(share);
    return share;
  }

  /** The live link to an album, if any. */
  linkTo(albumId: string): FakeShare | undefined {
    return this.shares.find((s) => s.source.kind === "label" && s.source.value === albumId);
  }

  /** The data server, as Photos' routes reach it through `signedFetch`. */
  async signed(path: string, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    const url = new URL(path, "http://data.test");
    if (!url.pathname.startsWith("/app-data/db/") && !url.pathname.startsWith("/data/public-shares")) {
      return this.data.fetch(path, init);
    }
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;

    if (url.pathname.startsWith("/app-data/db/")) return this.tables.respond(url, method, body);

    if (url.pathname.startsWith("/data/public-shares")) {
      if (this.cloud === "never-joined") {
        return Response.json({ error: "Cloud is not configured (no apiGatewayUrl / STARKEEP_CLOUD_URL)" }, { status: 503 });
      }
      if (this.cloud === "offline") {
        return Response.json({ error: "cloud request failed: fetch failed" }, { status: 502 });
      }
      if (this.cloud === "busy") return Response.json({ message: "Service Unavailable" }, { status: 503 });
      const id = url.pathname.split("/")[3];
      if (!id && method === "GET") return Response.json({ publicShares: this.shares, mayPublish: this.mayPublish });
      if (!id && method === "POST") {
        if (!this.mayPublish) {
          return Response.json({ error: "photos was not approved to publish public links" }, { status: 403 });
        }
        const share: FakeShare = {
          id: `00000000-0000-0000-0000-${String(++shareSeq).padStart(12, "0")}`,
          linkToken: `tok${shareSeq}`.padEnd(22, "x"),
          source: body!.source as FakeShare["source"],
          title: String(body!.title),
          createdAtMs: Date.now(),
          expiresAtMs: expiryOf(body!.lifetime) ?? null,
        };
        this.shares.push(share);
        return Response.json({ publicShare: share }, { status: 201 });
      }
      const index = this.shares.findIndex((s) => s.id === id);
      if (index < 0) return Response.json({ error: "Not found" }, { status: 404 });
      if (method === "DELETE") {
        this.shares.splice(index, 1);
        this.stopped.push(id!);
        return Response.json({ deleted: id });
      }
      if (method === "PATCH") {
        const share = this.shares[index]!;
        if (typeof body?.title === "string") share.title = body.title;
        if (body?.rotateLink === true) share.linkToken = `rot${++shareSeq}`.padEnd(22, "x");
        const expiry = expiryOf(body?.lifetime);
        if (expiry !== undefined) share.expiresAtMs = expiry;
        return Response.json({ publicShare: share });
      }
    }

    return this.data.fetch(path, init);
  }

  /**
   * The browser's `fetch`: Photos' own routes run in process, the renditions
   * route answers a ready file for every photo, and `gateway` can turn a
   * request away as a busy cloud deployment does.
   */
  browserFetch(options: {
    runtimeConfig: Record<string, unknown>;
    /** Where the page is mounted: `/apps/photos` in the cloud. */
    basePath?: string;
    gateway?: (method: string, path: string) => Response | null;
  }) {
    return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const raw = String(input instanceof Request ? input.url : input);
      const url = new URL(raw, "http://photos.test");
      const base = options.basePath ?? "";
      const path = base && url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname;
      const method = init?.method ?? "GET";
      if (path.includes("starkeep-runtime-config")) return Response.json(options.runtimeConfig);
      if (raw.startsWith("https://storage.invalid/")) return new Response(null, { status: 200 });
      const turnedAway = options.gateway?.(method, path);
      if (turnedAway) return turnedAway;
      // Photos' proxy passes the rest of the path on to the data server.
      if (path.startsWith("/api/local-data/")) return this.data.fetch(path.slice("/api/local-data".length) + url.search, init);
      if (path === "/api/photos/renditions") return Response.json(renditionsAnswer(String(init?.body)));
      const req = new Request(new URL(path + url.search, url), {
        method,
        ...(init?.body ? { body: init.body as string, headers: { "Content-Type": "application/json" } } : {}),
      });
      for (const [m, pattern, handler] of ROUTES) {
        const match = method === m ? pattern.exec(path) : null;
        if (!match) continue;
        const answer = await handler(req, match[1]!);
        return path.startsWith("/api/public-links") && this.breaksOff(method, answer.ok) ? brokenOff(answer) : answer;
      }
      return this.data.unmodelledAnswer(method, path);
    };
  }
}

type Handler = (req: Request, id: string) => Promise<Response>;

const ROUTES: Array<[string, RegExp, Handler]> = [
  ["GET", /^\/api\/photos\/library$/, (req) => libraryRoute.GET(req)],
  ["GET", /^\/api\/photos\/cover$/, (req) => coverRoute.GET(req)],
  ["GET", /^\/api\/albums$/, (req) => albumRoutes.GET(req)],
  ["POST", /^\/api\/albums$/, (req) => albumRoutes.POST(req)],
  ["POST", /^\/api\/albums\/([^/]+)\/members$/, (req, id) => albumRoutes.POST_MEMBERS(req, id)],
  ["PATCH", /^\/api\/albums\/([^/]+)$/, (req, id) => albumRoutes.PATCH(req, id)],
  ["DELETE", /^\/api\/albums\/([^/]+)$/, (req, id) => albumRoutes.DELETE(req, id)],
  ["GET", /^\/api\/public-links$/, (req) => publicLinkRoutes.GET(req)],
  ["POST", /^\/api\/public-links$/, (req) => publicLinkRoutes.POST(req)],
  ["PATCH", /^\/api\/public-links\/([^/]+)$/, (req, id) => publicLinkRoutes.PATCH(req, id)],
  ["DELETE", /^\/api\/public-links\/([^/]+)$/, (req, id) => publicLinkRoutes.DELETE(req, id)],
];

/**
 * Fail the test file when a test reaches a request that the fake does not
 * model (STA-399, R1). A plain test fails in `afterEach`. Vitest turns every
 * error of an `it.fails` test, its `afterEach` hooks included, into the
 * expected failure, so the guard collects those tests' unmodelled requests
 * and fails in `afterAll`, which Vitest never turns.
 */
export function failOnUnmodelledRequests(current: () => FakePlane): void {
  const inExpectedFailures: string[] = [];
  afterEach(({ task }) => {
    const unmodelled = current().unmodelled;
    if (task.fails) inExpectedFailures.push(...unmodelled.map((request) => `${task.name}: ${request}`));
    else expect(unmodelled).toEqual([]);
  });
  afterAll(() => {
    expect(inExpectedFailures, "expected failures that reached a request the fake does not model").toEqual([]);
  });
}

/** The cloud's expiry for a link lifetime from now: undefined for none given, null for "never". */
function expiryOf(lifetime: unknown): number | null | undefined {
  if (lifetime === "never") return null;
  const days = { "1d": 1, "7d": 7, "30d": 30, "1y": 365 }[String(lifetime)];
  return days === undefined ? undefined : Date.now() + days * 86_400_000;
}

/**
 * The answer as the browser receives it when the connection drops midway: the
 * status and the headers arrive, then the first half of the body, and then
 * reading the rest fails as a lost connection does.
 */
async function brokenOff(answer: Response): Promise<Response> {
  const bytes = new Uint8Array(await answer.arrayBuffer());
  const part = bytes.slice(0, Math.ceil(bytes.length / 2));
  let sent = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent || part.length === 0) {
        controller.error(new TypeError("network error"));
        return;
      }
      sent = true;
      controller.enqueue(part);
    },
  });
  return new Response(body, { status: answer.status, headers: answer.headers });
}

/** The renditions route: a ready file for every record asked about. */
function renditionsAnswer(body: string) {
  const { requests } = JSON.parse(body) as {
    requests: Array<{ recordId: string; requiredLongEdge: number }>;
  };
  return {
    policies: POLICIES,
    results: requests.map(({ recordId, requiredLongEdge }) => {
      const target = canonicalTarget(POLICIES.still, requiredLongEdge);
      return {
        recordId,
        status: "resolved" as const,
        mediaKind: "still" as const,
        policyVersion: POLICIES.still.version,
        canonicalTargetLongEdge: target,
        decision: {
          ideal: {
            id: `${recordId}-${target}`,
            available: true,
            longEdge: target,
            width: target,
            height: Math.round(target * 0.75),
            url: `https://files.test/${recordId}-${target}`,
          },
        },
      };
    }),
  };
}

/** Every observed element counts as on screen at once. */
export class OnScreenObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(target: Element): void {
    queueMicrotask(() =>
      this.callback(
        [{ target, isIntersecting: true } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      ),
    );
  }
  disconnect(): void {}
  unobserve(): void {}
}

/** The live-update stream the local page listens on; a test sends its messages. */
export const streams: FakeEventSource[] = [];

export class FakeEventSource {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor() {
    streams.push(this);
  }
  close(): void {
    this.closed = true;
  }
}

/** Tell every open page that the local data changed, as the data server's event stream does. */
export async function announceChange(): Promise<void> {
  await act(async () => {
    for (const s of streams) if (!s.closed) s.onmessage?.(new MessageEvent("message", { data: "{}" }));
  });
}

/** A fake measured width: under jsdom every element measures zero wide. */
export const MEASURED = {
  width: 1000,
  height: 800,
  top: 0,
  left: 0,
  right: 1000,
  bottom: 800,
  x: 0,
  y: 0,
  toJSON: () => ({}),
} as DOMRect;

function Shell() {
  const { state } = usePhotoContext();
  return (
    <RenditionResolutionProvider policies={state.policies}>
      <CoverImageProvider>
        <PhotosAppInner />
      </CoverImageProvider>
    </RenditionResolutionProvider>
  );
}

export async function settle(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
  }
}

/** Open Photos in a browser tab. */
export async function openPhotos() {
  const view = render(
    <PhotoProvider>
      <Shell />
    </PhotoProvider>,
  );
  await settle();
  return view;
}

/** The grid's tiles, by record id. */
export function tileIds(): string[] {
  return [...document.querySelectorAll("[data-record-id]")].map((el) => el.getAttribute("data-record-id")!);
}

/**
 * Collect the promise rejections nothing handles while `run` goes on.
 *
 * A form whose submit handler lets a failed save escape leaves an unhandled
 * rejection, which Vitest would report against the whole run rather than the
 * test that caused it.
 */
export async function collectUnhandledRejections(run: () => Promise<void>): Promise<unknown[]> {
  const saved = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  const caught: unknown[] = [];
  const onRejection = (reason: unknown) => caught.push(reason);
  process.on("unhandledRejection", onRejection);
  try {
    await run();
    await settle(2);
  } finally {
    process.off("unhandledRejection", onRejection);
    for (const listener of saved) process.on("unhandledRejection", listener);
  }
  return caught;
}
