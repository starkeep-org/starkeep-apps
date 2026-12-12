/**
 * A fake data plane and network for the album tests that render the whole
 * Photos page.
 *
 * The page, its data client and Photos' own album, public-link and library
 * routes all run for real. The browser's `fetch` reaches those routes in
 * process, and the routes' signed calls (`signedFetch`, which each test file
 * mocks) reach {@link FakePlane}, which keeps records, album labels and the
 * cloud's public links in memory. Photos' private tables are the platform's own
 * code over a real database (`photos-tables.ts`). The rest of the plane follows
 * the platform's rules that matter here:
 *
 * - A label write never moves the record's `updated_at`
 *   (starkeep-core's label conformance test "does not touch the records table
 *   when a label is written").
 * - One key holds at most 32 values on one record, and a write past it is
 *   refused whole with `InvalidLabelWrite`.
 * - On a computer, public links live in the cloud. The local data server
 *   answers 503 "Cloud is not configured …" on a computer that never joined a
 *   cloud, and 502 "cloud request failed …" while the cloud cannot be reached.
 *   It passes the cloud's own answers through, so a busy cloud shows as the
 *   gateway's 503, which carries no `error`.
 * - Registering bytes that are already in the library answers the existing
 *   record, without its labels, and `deduped: true`.
 * - A metadata write moves the record's `updated_at`, so the page's next
 *   refresh returns the record again with its labels. "Add Photo" writes
 *   metadata after every registration, a repeated one included.
 */
import { createHash } from "node:crypto";
import React from "react";
import { act, render } from "@testing-library/react";
import { PhotosAppInner } from "../app";
import { PhotoProvider, RenditionResolutionProvider, usePhotoContext } from "../src/photos-ui";
import { CoverImageProvider } from "../src/lib/CoverImage";
import * as albumRoutes from "../src/routes/albums";
import * as publicLinkRoutes from "../src/routes/public-links";
import * as libraryRoute from "../src/routes/photos/library";
import { PhotosTables } from "./photos-tables";
import { canonicalTarget, currentRenditionPolicies } from "../src/photos-lib/rendition-policy";

const POLICIES = currentRenditionPolicies();

export const LABEL_CAP_DETAIL = (recordId: string) =>
  `more than 32 values for key "album" on record "${recordId}"`;

export interface FakeRecord {
  id: string;
  fileName: string;
  bytes: Uint8Array<ArrayBuffer>;
  updatedAt: string;
  albums: Set<string>;
}

export interface FakeShare {
  id: string;
  linkToken: string;
  source: { kind: "label"; key: string; value: string } | { kind: "record"; recordId: string };
  title: string;
  createdAtMs: number;
  expiresAtMs: number | null;
}

/** Whether this computer reaches the cloud: Photos in the cloud always does. A busy one turns requests away. */
export type CloudState = "never-joined" | "offline" | "busy" | "online";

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

export class FakePlane {
  readonly records = new Map<string, FakeRecord>();
  readonly tables = new PhotosTables();
  readonly shares: FakeShare[] = [];
  /** Shares stopped through the platform, by id. */
  readonly stopped: string[] = [];
  /** Records whose bytes "Add Photo" registered again, by id. */
  readonly repeatedAdds: string[] = [];
  cloud: CloudState = "online";
  mayPublish = true;

  addRecord(id: string, albums: readonly string[] = [], fileName = `${id}.jpg`): FakeRecord {
    const record: FakeRecord = {
      id,
      fileName,
      bytes: new TextEncoder().encode(`bytes of ${id}`),
      updatedAt: `2026-12-0${(this.records.size % 9) + 1}T10:00:00.000Z`,
      albums: new Set(albums),
    };
    this.records.set(id, record);
    return record;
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

  /** A record as the data server renders it on a list with `include=metadata,labels`. */
  private render(record: FakeRecord, withLabels: boolean) {
    return {
      id: record.id,
      type: "image",
      mime_type: "image/jpeg",
      size_bytes: record.bytes.byteLength,
      created_at: record.updatedAt,
      updated_at: record.updatedAt,
      sync_status: "synced",
      content_hash: sha256(record.bytes),
      object_storage_key: `common-data/image/${record.id}`,
      original_filename: record.fileName,
      parent_id: null,
      metadata: { recordId: record.id, width: 4000, height: 3000, captured_at: record.updatedAt },
      ...(withLabels
        ? { labels: [...record.albums].map((value) => ({ app_id: "photos", key: "album", value })) }
        : {}),
    };
  }

  /** The data server, as Photos' routes reach it through `signedFetch`. */
  async signed(path: string, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    const url = new URL(path, "http://data.test");
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;

    if (url.pathname === "/data/records" && method === "GET") {
      const q = url.searchParams;
      if (q.get("labelValue")) {
        const ids = [...this.records.values()].filter((r) => r.albums.has(q.get("labelValue")!)).map((r) => ({ id: r.id }));
        return Response.json({ records: ids, nextCursor: null });
      }
      if (q.get("deleted") === "only") return Response.json({ records: [], hasMore: false });
      const after = q.get("updated_after");
      const records = [...this.records.values()]
        .filter((r) => after === null || r.updatedAt > after)
        .sort((a, b) => (after === null ? b.updatedAt.localeCompare(a.updatedAt) : a.updatedAt.localeCompare(b.updatedAt)))
        .map((r) => this.render(r, true));
      return Response.json({ records, hasMore: false, nextCursor: null });
    }

    if ((url.pathname === "/data/labels" || url.pathname === "/data/labels/retract") && method === "POST") {
      const labels = (body?.labels ?? []) as Array<{ recordId: string; key: string; value: string }>;
      if (url.pathname === "/data/labels") {
        const after = new Map<string, Set<string>>();
        for (const l of labels) {
          const set = after.get(l.recordId) ?? new Set(this.records.get(l.recordId)?.albums ?? []);
          set.add(l.value);
          after.set(l.recordId, set);
          if (set.size > 32) {
            return Response.json({ error: "InvalidLabelWrite", detail: LABEL_CAP_DETAIL(l.recordId) }, { status: 400 });
          }
        }
      }
      for (const l of labels) {
        const record = this.records.get(l.recordId);
        if (!record) continue;
        if (url.pathname === "/data/labels") record.albums.add(l.value);
        else record.albums.delete(l.value);
      }
      return Response.json({ ok: true });
    }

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
          expiresAtMs: null,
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
        return Response.json({ publicShare: share });
      }
    }

    return Response.json({ error: `the fake data plane has no ${method} ${url.pathname}` }, { status: 404 });
  }

  /** The browser's own data-plane calls through `/api/local-data`, which the proxy passes on. */
  private browserData(path: string, init?: RequestInit): Response {
    const method = init?.method ?? "GET";
    if (path.endsWith("/files/presign")) return Response.json({ url: "https://storage.invalid/put" });
    if (path.endsWith("/data/records") && method === "POST") {
      const body = JSON.parse(String(init!.body)) as { contentHash: string; fileName: string };
      const existing = [...this.records.values()].find((r) => sha256(r.bytes) === body.contentHash);
      if (existing) {
        this.repeatedAdds.push(existing.id);
        return Response.json({ record: this.render(existing, false), deduped: true });
      }
      return Response.json({ error: "this fake registers no new photos" }, { status: 500 });
    }
    const metadata = /\/data\/records\/([^/]+)\/metadata$/.exec(path);
    if (metadata && method === "POST") {
      const record = this.records.get(decodeURIComponent(metadata[1]!));
      if (!record) return Response.json({ error: "Record not found" }, { status: 404 });
      record.updatedAt = new Date().toISOString();
      return Response.json({ ok: true });
    }
    return Response.json({});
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
      if (path.startsWith("/api/local-data/")) return this.browserData(path, init);
      if (path === "/api/photos/renditions") return Response.json(renditionsAnswer(String(init?.body)));
      const req = new Request(new URL(path + url.search, url), {
        method,
        ...(init?.body ? { body: init.body as string, headers: { "Content-Type": "application/json" } } : {}),
      });
      for (const [m, pattern, handler] of ROUTES) {
        const match = method === m ? pattern.exec(path) : null;
        if (match) return handler(req, match[1]!);
      }
      return Response.json({ error: `no route for ${method} ${path}` }, { status: 404 });
    };
  }
}

type Handler = (req: Request, id: string) => Promise<Response>;

const ROUTES: Array<[string, RegExp, Handler]> = [
  ["GET", /^\/api\/photos\/library$/, (req) => libraryRoute.GET(req)],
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

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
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
