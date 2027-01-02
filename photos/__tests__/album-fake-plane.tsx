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
 * - A page token continues after the last record of a page, by that record's
 *   place in the order and not by a count. With `label`, the order is the
 *   label's value and then the id, so a photo in two albums comes twice.
 * - Each change carries the time of the device that made it, its writer. A slow
 *   device's changes can therefore reach the plane below the newest change.
 *   `updated_after` skips them. `POST /data/records/changes` answers by writer
 *   and brings them. An older data server knows only the first question.
 * - A cloud that keeps pictures names each link's picture, or null. It changes
 *   a picture only for a device that names the version it holds, and answers
 *   409 otherwise. An older cloud names none and ignores one with a new link.
 */
import { createHash } from "node:crypto";
import React from "react";
import { act, render } from "@testing-library/react";
import { PhotosAppInner } from "../app";
import { PhotoProvider, RenditionResolutionProvider, usePhotoContext } from "../src/photos-ui";
import { CoverImageProvider } from "../src/lib/CoverImage";
import * as albumRoutes from "../src/routes/albums";
import * as publicLinkRoutes from "../src/routes/public-links";
import * as changesRoute from "../src/routes/photos/changes";
import * as libraryRoute from "../src/routes/photos/library";
import { CloudBusyError } from "../src/photos-lib/image-processing/link-picture";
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
  /** The device that made the last change. */
  writer: string;
  /** Both follow `updatedAt` unless a test names them. A null capture time is unknown. */
  capturedAt?: string | null;
  createdAt?: string;
  albums: Set<string>;
}

export interface FakeShare {
  id: string;
  linkToken: string;
  source: { kind: "label"; key: string; value: string } | { kind: "record"; recordId: string };
  title: string;
  createdAtMs: number;
  expiresAtMs: number | null;
  /** Absent on an older cloud. */
  preview?: { recordId: string; version: string } | null;
}

/** What "Sync now" does on the fake computer. */
export interface FakeSync {
  /** Brings the changes of other devices. */
  bring?: () => void;
  /** The channels whose rows stay behind the cloud's: after a failure, in a pause, during an update. */
  behind?: readonly string[];
  /** A file still uploads. A sync that does not ask for rows alone waits ten seconds for it. */
  uploads?: boolean;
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

function capturedAtOf(record: FakeRecord): string | null {
  return record.capturedAt === undefined ? record.updatedAt : record.capturedAt;
}

function createdAtOf(record: FakeRecord): string {
  return record.createdAt ?? record.updatedAt;
}

/** `text` with each character turned round, so that ascending order reads newest first. */
function descending(text: string): string {
  return [...text].map((c) => String.fromCharCode(0xffff - c.charCodeAt(0))).join("");
}

function compareKeys(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return 0;
}

/** The device that makes a change when a test names none. */
const COMPUTER = "computer";

let shareSeq = 0;

export class FakePlane {
  readonly records = new Map<string, FakeRecord>();
  readonly tables = new PhotosTables();
  readonly shares: FakeShare[] = [];
  /** Shares stopped through the platform, by id. */
  readonly stopped: string[] = [];
  /** Records whose bytes "Add Photo" registered again, by id. */
  readonly repeatedAdds: string[] = [];
  /** When and on which device each deleted record went, by id. */
  readonly tombstones = new Map<string, { at: string; writer: string }>();
  /** The queries of `GET /data/records`, in order. */
  readonly listed: URLSearchParams[] = [];
  /** The bodies of `POST /data/records/changes`, in order. */
  readonly changesAsked: Array<{ since: string | null; limit: number; include: string[]; notLabel: string }> = [];
  /** Whether the data server knows `POST /data/records/changes`. An older one does not. */
  answersChanges = true;
  /** Raised when the app's access changes: the values handed out before are refused. */
  access = 1;
  /** The most records one page holds, below the 500 that Photos asks for. */
  pageSize = 500;
  cloud: CloudState = "online";
  mayPublish = true;
  /** Whether the cloud keeps a picture with each link. */
  keepsPictures = false;
  /** Why the cloud refuses every picture, or null. */
  pictureError: string | null = null;
  /** The pictures that reached the cloud, in order: with a new link, or as a change. Null removes one. */
  readonly pictures: Array<{ by: "creation" | "change"; photoId: string | null }> = [];
  /** The photos that Photos' server made a picture of, in order. */
  readonly drawn: string[] = [];
  /** Runs before the server answers with a picture, to hold it back or to fail. */
  drawing: (photoId: string) => Promise<void> | void = () => {};
  /** The photos that the server has no picture for. */
  readonly undrawable = new Set<string>();
  sync: FakeSync = {};
  /** How often the page asked the computer to sync. */
  synced = 0;

  addRecord(id: string, albums: readonly string[] = [], fileName = `${id}.jpg`): FakeRecord {
    const record: FakeRecord = {
      id,
      fileName,
      bytes: new TextEncoder().encode(`bytes of ${id}`),
      updatedAt: `2026-12-0${(this.records.size % 9) + 1}T10:00:00.000Z`,
      writer: COMPUTER,
      albums: new Set(albums),
    };
    this.records.set(id, record);
    return record;
  }

  /** A photo with its own capture time. It counts as added and changed at `updatedAt`. */
  addPhoto(
    id: string,
    capturedAt: string | null,
    options: { updatedAt?: string; albums?: readonly string[]; writer?: string } = {},
  ): FakeRecord {
    const record = this.addRecord(id, options.albums ?? []);
    record.capturedAt = capturedAt;
    record.updatedAt = options.updatedAt ?? "2026-12-01T10:00:00.000Z";
    record.createdAt = record.updatedAt;
    record.writer = options.writer ?? COMPUTER;
    return record;
  }

  /** Delete a record on another device. */
  removeRecord(id: string, deletedAt: string, writer = COMPUTER): void {
    this.records.delete(id);
    this.tombstones.set(id, { at: deletedAt, writer });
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

  /** Photos' own route that makes the picture of a photo for a link. */
  private async picture(photoId: string): Promise<Response> {
    this.drawn.push(photoId);
    try {
      await this.drawing(photoId);
    } catch (err) {
      return Response.json({ error: "The picture couldn't be made." }, { status: err instanceof CloudBusyError ? 503 : 502 });
    }
    const record = this.records.get(photoId);
    if (!record || this.undrawable.has(photoId)) return Response.json({ picture: null });
    return Response.json({ picture: { recordId: photoId, bytes: "AAAA" } });
  }

  /** What the cloud keeps of a picture that a device sent. */
  private keep(by: "creation" | "change", sent: Record<string, string> | null): FakeShare["preview"] {
    this.pictures.push({ by, photoId: sent?.recordId ?? null });
    return sent && { recordId: sent.recordId!, version: `v${++shareSeq}` };
  }

  /** A record as the data server renders it on a list with `include=metadata,labels`. */
  private render(record: FakeRecord, withLabels: boolean) {
    return {
      id: record.id,
      type: "image",
      mime_type: "image/jpeg",
      size_bytes: record.bytes.byteLength,
      created_at: createdAtOf(record),
      updated_at: record.updatedAt,
      sync_status: "synced",
      content_hash: sha256(record.bytes),
      object_storage_key: `common-data/image/${record.id}`,
      original_filename: record.fileName,
      parent_id: null,
      metadata: { recordId: record.id, width: 4000, height: 3000, captured_at: capturedAtOf(record) },
      ...(withLabels
        ? { labels: [...record.albums].map((value) => ({ app_id: "photos", key: "album", value })) }
        : {}),
    };
  }

  /** One page of `GET /data/records`. */
  private list(q: URLSearchParams) {
    const limit = Math.min(Number(q.get("limit") ?? 100), this.pageSize);
    const token = q.get("page_token");
    const after = q.get("updated_after");
    /** Each row beside its sort key. Keys compare text by text, ascending. */
    const cut = <T,>(rows: Array<{ key: string[]; row: T }>) => {
      rows.sort((a, b) => compareKeys(a.key, b.key));
      const from = token === null ? rows : rows.filter((r) => compareKeys(r.key, JSON.parse(token) as string[]) > 0);
      const page = from.slice(0, limit);
      const hasMore = from.length > limit;
      return {
        records: page.map((r) => r.row),
        hasMore,
        nextCursor: hasMore ? JSON.stringify(page.at(-1)!.key) : null,
      };
    };
    if (q.get("deleted") === "only") {
      const gone = [...this.tombstones].filter(([, { at }]) => after === null || at > after);
      return cut(gone.map(([id, { at }]) => ({ key: [at, id], row: { id, updated_at: at } })));
    }
    const { id } = JSON.parse(q.get("where") ?? "{}") as { id?: string | { in: string[] } };
    const wanted = typeof id === "object" ? id.in : id === undefined ? null : [id];
    const labels = q.get("include")?.split(",").includes("labels") ?? false;
    const live = [...this.records.values()].filter(
      (r) => (wanted === null || wanted.includes(r.id)) && (after === null || r.updatedAt > after),
    );
    if (q.get("label") === "photos/album") {
      const value = q.get("labelValue");
      return cut(
        live.flatMap((r) =>
          [...r.albums]
            .filter((album) => value === null || album === value)
            .map((album) => ({ key: [album, r.id], row: this.render(r, labels) })),
        ),
      );
    }
    const order = q.get("order") ?? "id.asc";
    const keyOf = (r: FakeRecord): string[] => {
      if (order === "captured_at.desc,created_at.desc") {
        const captured = capturedAtOf(r);
        return [captured === null ? "1" : "0", descending(captured ?? ""), descending(createdAtOf(r)), r.id];
      }
      if (order === "updated_at.asc") return [r.updatedAt, r.id];
      if (order === '[{"col":"updated_at","dir":"desc"}]') return [descending(r.updatedAt), r.id];
      if (order === "id.asc") return [r.id];
      throw new Error(`the fake data plane has no order ${order}`);
    };
    return cut(live.map((r) => ({ key: keyOf(r), row: this.render(r, labels) })));
  }

  /** One answer of `POST /data/records/changes`. The value holds the newest change of each writer. */
  private changes({ since, limit, include }: { since: string | null; limit: number; include: string[] }): Response {
    const rows = [
      ...[...this.records.values()].map((r) => ({ id: r.id, at: r.updatedAt, writer: r.writer })),
      ...[...this.tombstones].map(([id, { at, writer }]) => ({ id, at, writer })),
    ].sort((a, b) => compareKeys([a.writer, a.at, a.id], [b.writer, b.at, b.id]));
    // In ascending order, so the last row of each writer holds its newest change.
    const newest = Object.fromEntries(rows.map((r) => [r.writer, r.at]));
    const value = (marks: Record<string, string>) => JSON.stringify([this.access, marks]);
    if (since === null) return Response.json({ records: [], deleted: [], hasMore: false, next: value(newest) });
    const [access, marks] = JSON.parse(since) as [number, Record<string, string>];
    if (access !== this.access) {
      return Response.json({ error: "since is not a value this server can continue from" }, { status: 400 });
    }
    const changed = rows.filter((r) => r.at > (marks[r.writer] ?? ""));
    let size = Math.min(limit, this.pageSize);
    // A mark names a whole moment, so an answer never ends inside one.
    const splits = (at: number) =>
      at < changed.length && changed[at]!.writer === changed[at - 1]!.writer && changed[at]!.at === changed[at - 1]!.at;
    while (splits(size)) size += 1;
    const page = changed.slice(0, size);
    const hasMore = changed.length > size;
    const reached = hasMore ? { ...marks, ...Object.fromEntries(page.map((r) => [r.writer, r.at])) } : newest;
    return Response.json({
      records: page.flatMap(({ id }) => {
        const record = this.records.get(id);
        return record ? [this.render(record, include.includes("labels"))] : [];
      }),
      deleted: page.filter(({ id }) => !this.records.has(id)).map(({ id }) => id),
      hasMore,
      next: value(reached),
    });
  }

  /** The data server, as Photos' routes reach it through `signedFetch`. */
  async signed(path: string, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    const url = new URL(path, "http://data.test");
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;

    if (url.pathname === "/data/records" && method === "GET") {
      const q = url.searchParams;
      this.listed.push(q);
      return Response.json(this.list(q));
    }

    if (url.pathname === "/data/records/changes" && method === "POST" && this.answersChanges) {
      const asked = body as unknown as (typeof this.changesAsked)[number];
      this.changesAsked.push(asked);
      return this.changes(asked);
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
        const sent = body!.preview as Record<string, string> | undefined;
        if (this.keepsPictures) share.preview = sent && !this.pictureError ? this.keep("creation", sent) : null;
        this.shares.push(share);
        const previewError = sent && this.keepsPictures ? (this.pictureError ?? undefined) : undefined;
        return Response.json({ publicShare: share, previewError }, { status: 201 });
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
        if (body?.lifetime !== undefined) {
          share.expiresAtMs = body.lifetime === "never" ? null : Date.now() + 30 * 86_400_000;
        }
        if (body?.preview !== undefined) {
          if (!this.keepsPictures) return Response.json({ error: "Nothing to change" }, { status: 400 });
          if (body.seenPreviewVersion !== (share.preview?.version ?? null)) {
            const error = "Another device changed the preview picture first";
            return Response.json({ error, code: "PREVIEW_CHANGED", publicShare: share }, { status: 409 });
          }
          share.preview = this.keep("change", body.preview as Record<string, string> | null);
        }
        if (body?.rotateLink === true) share.linkToken = `rot${++shareSeq}`.padEnd(22, "x");
        return Response.json({ publicShare: share });
      }
    }

    return Response.json({ error: `the fake data plane has no ${method} ${url.pathname}` }, { status: 404 });
  }

  /** The browser's own data-plane calls through `/api/local-data`, which the proxy passes on. */
  private async browserData(path: string, query: URLSearchParams, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    if (path.endsWith("/sync/now") && method === "POST") {
      this.synced += 1;
      this.sync.bring?.();
      const { behind = [], uploads = false } = this.sync;
      if (query.get("rows_only") !== "1") {
        if (uploads) await new Promise((resolve) => setTimeout(resolve, 10_000));
        return Response.json({ applied: 0, shipped: 0, complete: behind.length === 0 && !uploads });
      }
      const perApp = ["starkeep-drive", "photos", "other"].map((appId) => ({ appId, rowsComplete: !behind.includes(appId) }));
      return Response.json({ applied: 0, shipped: 0, perApp });
    }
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
    /** Runs once a route has answered and before the page hears it, to hold an answer back. */
    delivery?: (path: string, query: URLSearchParams) => Promise<void> | void;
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
      if (path.startsWith("/api/local-data/")) return this.browserData(path, url.searchParams, init);
      if (path === "/api/link-picture") {
        return this.picture((JSON.parse(String(init!.body)) as { photoId: string }).photoId);
      }
      if (path === "/api/photos/renditions") return Response.json(renditionsAnswer(String(init?.body)));
      const req = new Request(new URL(path + url.search, url), {
        method,
        ...(init?.body ? { body: init.body as string, headers: { "Content-Type": "application/json" } } : {}),
      });
      for (const [m, pattern, handler] of ROUTES) {
        const match = method === m ? pattern.exec(path) : null;
        if (!match) continue;
        const answer = await handler(req, match[1]!);
        await options.delivery?.(path, url.searchParams);
        return answer;
      }
      return Response.json({ error: `no route for ${method} ${path}` }, { status: 404 });
    };
  }
}

type Handler = (req: Request, id: string) => Promise<Response>;

const ROUTES: Array<[string, RegExp, Handler]> = [
  ["GET", /^\/api\/photos\/library$/, (req) => libraryRoute.GET(req)],
  ["POST", /^\/api\/photos\/library\/changes$/, (req) => changesRoute.POST(req)],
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

/** The grid's end in view: `scrollToEnd` brings it there once, and every tile always is. */
const gridEnds = new Set<ScrollObserver>();

export class ScrollObserver {
  private readonly ends = new Set<Element>();
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(target: Element): void {
    if (target.getAttribute("data-testid") === "grid-end") {
      this.ends.add(target);
      gridEnds.add(this);
      return;
    }
    queueMicrotask(() => this.see(target));
  }
  /** Tell the page that `target`, or the end of the grid, came into view. */
  see(target?: Element): void {
    for (const each of target ? [target] : this.ends) {
      this.callback(
        [{ target: each, isIntersecting: true } as unknown as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      );
    }
  }
  disconnect(): void {
    gridEnds.delete(this);
    this.ends.clear();
  }
  unobserve(): void {}
}

export async function scrollToEnd(): Promise<void> {
  await act(async () => {
    for (const observer of [...gridEnds]) observer.see();
  });
  await settle(2);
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

/** The whole page, as `App` nests it behind the sign-in. */
export function PhotosPage() {
  return (
    <PhotoProvider>
      <Shell />
    </PhotoProvider>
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
  const view = render(<PhotosPage />);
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
