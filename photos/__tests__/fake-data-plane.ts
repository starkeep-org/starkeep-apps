/**
 * The local data server's record plane, as the album tests and the
 * conformance suite meet it.
 *
 * One route table serves both ways in: Photos' signed calls (`signedFetch`)
 * and the browser's `/api/local-data/<path>` requests, which Photos' proxy
 * passes on to the same data server. The plane keeps records, their bytes and
 * their album labels in memory, and follows the real server's rules:
 *
 * - A label write never moves the record's `updated_at`
 *   (starkeep-core's label conformance test "does not touch the records table
 *   when a label is written").
 * - One key holds at most 32 values on one record, and a write past the cap,
 *   or a write to a record that does not exist, is refused whole with
 *   `InvalidLabelWrite`.
 * - Registering bytes that already sit in the library under the same name
 *   answers the existing record, without its labels, and `deduped: true`.
 * - A metadata write moves the record's `updated_at`, so the next "updated
 *   after" read returns the record again with its labels.
 * - An "updated after" read includes the cursor's own millisecond, so a
 *   record whose `updated_at` equals the cursor comes back again.
 *
 * A request that no route models answers 501 `UnmodelledRoute` and lands in
 * {@link FakeDataPlane.unmodelled}, so a test that reaches it fails instead of
 * passing on an empty success. The album test files check the list after each
 * test.
 *
 * Every write route below names its case in `data-plane-cases.ts`, and
 * `photos/e2e/data-plane-conformance.spec.ts` (tier 2) runs each case against
 * the real local data server and against this plane. A change to this file
 * needs a tier-2 run. A new write route needs a new case: the check
 * "every write route has a conformance case" in `fake-data-plane.test.ts`
 * fails until the case exists.
 *
 * This module stays free of React and of Photos' page code, so the Playwright
 * spec can load it.
 */
import { createHash } from "node:crypto";

export const LABEL_VALUES_PER_KEY_MAX = 32;

export const LABEL_CAP_DETAIL = (recordId: string) =>
  `more than ${LABEL_VALUES_PER_KEY_MAX} values for key "album" on record "${recordId}"`;

export const UNKNOWN_RECORD_DETAIL = (recordId: string) => `record "${recordId}" does not exist`;

/** The only label key the plane models; Photos keeps albums under it. */
export const ALBUM_KEY = "album";

export interface FakeRecord {
  id: string;
  fileName: string;
  bytes: Uint8Array<ArrayBuffer>;
  updatedAt: string;
  albums: Set<string>;
}

/** A request the plane does not model, as `METHOD /path`. */
export type UnmodelledRequest = string;

interface Request {
  method: string;
  url: URL;
  /** The parsed JSON body, or the raw bytes of a binary one. */
  body: unknown;
  match: RegExpExecArray;
}

interface Route {
  method: string;
  pattern: RegExp;
  /** Whether the route changes the plane's state, and so needs a conformance case. */
  write: boolean;
  answer: (plane: FakeDataPlane, req: Request) => Response;
}

/** `METHOD /path` names a route in the case table. */
export function routeName(route: { method: string; pattern: RegExp }): string {
  return `${route.method} ${route.pattern.source.replace(/^\^|\$$/g, "").replace(/\\\//g, "/")}`;
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const ROUTES: readonly Route[] = [
  { method: "GET", pattern: /^\/data\/records$/, write: false, answer: (p, r) => p.list(r.url.searchParams) },
  {
    method: "GET",
    pattern: /^\/data\/records\/([^/]+)$/,
    write: false,
    answer: (p, r) => {
      const record = p.records.get(decodeURIComponent(r.match[1]!));
      if (!record) return Response.json({ error: "Record not found" }, { status: 404 });
      const withLabels = r.url.searchParams.get("include")?.split(",").includes("labels") ?? false;
      return Response.json({ record: p.render(record, withLabels) });
    },
  },
  {
    method: "GET",
    pattern: /^\/data\/records\/([^/]+)\/metadata\/image$/,
    write: false,
    answer: (p, r) => {
      const record = p.records.get(decodeURIComponent(r.match[1]!));
      if (!record) return Response.json({ error: "Record not found" }, { status: 404 });
      return Response.json({ metadata: p.render(record, false).metadata });
    },
  },
  {
    method: "GET",
    pattern: /^\/app-data\/files\/(.+)$/,
    write: false,
    // Photos keeps no app-private file in these tests, such as its cover image.
    answer: () => Response.json({ error: "File not found" }, { status: 404 }),
  },
  { method: "POST", pattern: /^\/data\/files$/, write: true, answer: (p, r) => p.store(r) },
  {
    method: "POST",
    pattern: /^\/files\/presign$/,
    write: false,
    // The upload URL only; the bytes never reach the plane through it.
    answer: () => Response.json({ url: "https://storage.invalid/put" }),
  },
  { method: "POST", pattern: /^\/data\/records$/, write: true, answer: (p, r) => p.register(r.body) },
  {
    method: "POST",
    pattern: /^\/data\/records\/file-urls$/,
    write: false,
    answer: (p, r) => p.fileUrls(r.body),
  },
  {
    method: "POST",
    pattern: /^\/data\/records\/([^/]+)\/metadata$/,
    write: true,
    answer: (p, r) => {
      const record = p.records.get(decodeURIComponent(r.match[1]!));
      if (!record) return Response.json({ error: "Record not found" }, { status: 404 });
      record.updatedAt = p.now();
      return Response.json({ ok: true });
    },
  },
  { method: "POST", pattern: /^\/data\/labels$/, write: true, answer: (p, r) => p.addLabels(r.body) },
  { method: "POST", pattern: /^\/data\/labels\/retract$/, write: true, answer: (p, r) => p.retractLabels(r.body) },
];

/** The write routes, by name, that the conformance case table must cover. */
export const WRITE_ROUTES: readonly string[] = ROUTES.filter((r) => r.write).map(routeName);

type LabelEntry = { recordId?: string; key?: string; value?: string };

export class FakeDataPlane {
  readonly records = new Map<string, FakeRecord>();
  /** Bytes uploaded through `POST /data/files`, by content hash. */
  readonly blobs = new Map<string, Uint8Array<ArrayBuffer>>();
  /** Records whose bytes a registration named again, by id. */
  readonly repeatedAdds: string[] = [];
  /** The requests no route models, in order. */
  readonly unmodelled: UnmodelledRequest[] = [];
  private lastMs = 0;
  private recordSeq = 0;

  /** A clock that never answers the same instant twice, as the server's own clock does not. */
  now(): string {
    this.lastMs = Math.max(Date.now(), this.lastMs + 1);
    return new Date(this.lastMs).toISOString();
  }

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

  /**
   * Answer one request as the data server does. `path` is the server's own
   * path with its query, such as `/data/records?updated_after=…`.
   */
  async fetch(path: string, init?: RequestInit): Promise<Response> {
    const method = (init?.method ?? "GET").toUpperCase();
    const url = new URL(path, "http://data.test");
    for (const route of ROUTES) {
      if (route.method !== method) continue;
      const match = route.pattern.exec(url.pathname);
      if (match) return route.answer(this, { method, url, body: await readBody(init?.body), match });
    }
    return this.unmodelledAnswer(method, url.pathname);
  }

  /** The answer to a request nobody modelled, recorded so the test fails. */
  unmodelledAnswer(method: string, path: string): Response {
    this.unmodelled.push(`${method} ${path}`);
    return Response.json(
      { error: "UnmodelledRoute", detail: `the fake data plane has no ${method} ${path}` },
      { status: 501 },
    );
  }

  /** A record as the data server renders it on a list with `include=metadata,labels`. */
  render(record: FakeRecord, withLabels: boolean) {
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
        ? { labels: [...record.albums].map((value) => ({ app_id: "photos", key: ALBUM_KEY, value, label: `photos/${ALBUM_KEY}` })) }
        : {}),
    };
  }

  list(q: URLSearchParams): Response {
    if (q.get("labelValue")) {
      const ids = [...this.records.values()].filter((r) => r.albums.has(q.get("labelValue")!)).map((r) => ({ id: r.id }));
      return Response.json({ records: ids, nextCursor: null });
    }
    if (q.get("deleted") === "only") return Response.json({ records: [], hasMore: false });
    // The real bound is the instant's own millisecond: the server compares
    // each record's clock with the earliest clock of that millisecond, so a
    // record written in the cursor's millisecond comes back again.
    const raw = q.get("updated_after");
    const after = raw === null || Number.isNaN(Date.parse(raw)) ? null : Date.parse(raw);
    const records = [...this.records.values()]
      .filter((r) => after === null || Date.parse(r.updatedAt) >= after)
      .sort((a, b) => (after === null ? b.updatedAt.localeCompare(a.updatedAt) : a.updatedAt.localeCompare(b.updatedAt)))
      .map((r) => this.render(r, true));
    return Response.json({ records, hasMore: false, nextCursor: null });
  }

  store(req: Request): Response {
    if (!req.url.searchParams.get("type")) {
      return Response.json({ error: "type query param is required" }, { status: 400 });
    }
    if (!(req.body instanceof Uint8Array)) return this.unmodelledAnswer(req.method, `${req.url.pathname} (JSON body)`);
    const bytes = new Uint8Array(req.body);
    const contentHash = sha256(bytes);
    this.blobs.set(contentHash, bytes);
    return Response.json({ key: `common-data/image/${contentHash}`, contentHash, sizeBytes: bytes.byteLength });
  }

  register(raw: unknown): Response {
    const body = raw as { contentHash?: string; fileName?: string; parentId?: string };
    if (body.parentId) return this.unmodelledAnswer("POST", "/data/records (with a parent)");
    const fileName = body.fileName ?? null;
    // The real server dedups on parent, name and content together.
    const existing = [...this.records.values()].find(
      (r) => sha256(r.bytes) === body.contentHash && r.fileName === fileName,
    );
    if (existing) {
      this.repeatedAdds.push(existing.id);
      return Response.json({ record: this.render(existing, false), deduped: true });
    }
    const bytes = body.contentHash ? this.blobs.get(body.contentHash) : undefined;
    if (!bytes) {
      return Response.json(
        { error: "Blob not found at the content-addressed key. PUT it via a presigned URL first." },
        { status: 409 },
      );
    }
    const id = `fake${String(++this.recordSeq).padStart(22, "0")}`;
    const record: FakeRecord = { id, fileName: fileName ?? "", bytes, updatedAt: this.now(), albums: new Set() };
    this.records.set(id, record);
    return Response.json({ record: this.render(record, false) });
  }

  fileUrls(raw: unknown): Response {
    const ids = (raw as { ids?: unknown }).ids;
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === "string" && id.length > 0)) {
      return Response.json({ error: "ids must be a non-empty array of record ids" }, { status: 400 });
    }
    const urls: Record<string, { url: string; mimeType: string; sizeBytes: number }> = {};
    for (const id of new Set(ids as string[])) {
      const record = this.records.get(id);
      if (!record) continue;
      urls[id] = { url: `https://files.test/${id}`, mimeType: "image/jpeg", sizeBytes: record.bytes.byteLength };
    }
    return Response.json({ urls, expiresIn: 3600 });
  }

  addLabels(raw: unknown): Response {
    const labels = (raw as { labels?: LabelEntry[] }).labels;
    if (!Array.isArray(labels) || labels.length === 0) {
      return Response.json({ error: "labels must be a non-empty array" }, { status: 400 });
    }
    if (labels.some((l) => !l.recordId || !l.key)) {
      return Response.json({ error: "each label needs a recordId and a key" }, { status: 400 });
    }
    if (labels.some((l) => l.key !== ALBUM_KEY)) return this.unmodelledAnswer("POST", "/data/labels (a key other than album)");
    const after = new Map<string, Set<string>>();
    for (const l of labels) {
      const record = this.records.get(l.recordId!);
      if (!record) {
        return Response.json({ error: "InvalidLabelWrite", detail: UNKNOWN_RECORD_DETAIL(l.recordId!) }, { status: 400 });
      }
      const set = after.get(l.recordId!) ?? new Set(record.albums);
      set.add(l.value ?? "");
      after.set(l.recordId!, set);
      if (set.size > LABEL_VALUES_PER_KEY_MAX) {
        return Response.json({ error: "InvalidLabelWrite", detail: LABEL_CAP_DETAIL(l.recordId!) }, { status: 400 });
      }
    }
    let written = 0;
    for (const [id, values] of after) {
      const record = this.records.get(id)!;
      for (const value of values) if (!record.albums.has(value)) written++;
      record.albums = values;
    }
    return Response.json({ written });
  }

  retractLabels(raw: unknown): Response {
    const labels = (raw as { labels?: LabelEntry[] }).labels;
    if (!Array.isArray(labels) || labels.length === 0) {
      return Response.json({ error: "labels must be a non-empty array" }, { status: 400 });
    }
    if (labels.some((l) => !l.recordId || !l.key)) {
      return Response.json({ error: "each retraction needs a recordId and a key" }, { status: 400 });
    }
    if (labels.some((l) => l.key !== ALBUM_KEY)) {
      return this.unmodelledAnswer("POST", "/data/labels/retract (a key other than album)");
    }
    for (const l of labels) this.records.get(l.recordId!)?.albums.delete(l.value ?? "");
    return Response.json({ retracted: labels.length });
  }
}

async function readBody(body: BodyInit | null | undefined): Promise<unknown> {
  if (body === undefined || body === null) return null;
  if (typeof body === "string") return JSON.parse(body) as unknown;
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return new Uint8Array(await new Response(body).arrayBuffer());
}
