/**
 * The conformance cases of the album tests' fake data plane (STA-399, R2 and
 * R4).
 *
 * `photos/e2e/data-plane-conformance.spec.ts` runs every case against the
 * real local data server and against `fake-data-plane.ts`, and the two
 * outcomes must be equal. Each case names the fake's write routes it covers,
 * and `fake-data-plane.test.ts` checks that every write route has a case.
 *
 * A case reaches the plane only through `fetch` with the data server's own
 * paths, as Photos' signed calls and its browser proxy do, and seeds its
 * records through the same routes, so the one case runs unchanged on both
 * planes. An outcome holds what a caller can observe: each answer's status,
 * its `error` and `deduped`, and the record's state as a later read returns
 * it.
 */
import { createHash } from "node:crypto";
import { jpegWithExif } from "./jpeg-fixture";

/** A request as the cases send it: JSON text or raw bytes, with plain headers. */
export interface PlaneInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array<ArrayBuffer>;
}

/** A data server, as Photos reaches it with its own credential. */
export interface DataPlane {
  fetch(path: string, init?: PlaneInit): Promise<Response>;
}

export interface Answer {
  status: number;
  /** The answer's `error`, or null when it carries none. */
  error: string | null;
  deduped?: boolean;
}

export interface RecordState {
  /** Whether `updated_at` differs from its value before the case's write. */
  updatedAtMoved: boolean;
  /**
   * Whether an "updated after" read returns the record when its cursor lies
   * one millisecond past the record's `updated_at` before the write. The
   * read includes the cursor's own millisecond, so a cursor at that value
   * itself would return the record whether or not the write moved it.
   */
  listedAfterCursor: boolean;
  /**
   * Whether an "updated after" read returns the record when its cursor is the
   * record's `updated_at` before the write. The read includes the cursor's
   * own millisecond, and the album tests' fake relies on that rule.
   */
  listedAtOwnTime: boolean;
  /** The record's album labels, sorted. */
  albums: string[];
}

export interface CaseOutcome {
  answers: Answer[];
  record?: RecordState;
  /** Whether a repeated registration answered the first record. */
  sameRecord?: boolean;
}

/** The part of an outcome that a requirement states. */
export type IntendedOutcome = {
  answers?: Array<Partial<Answer>>;
  record?: Partial<RecordState>;
  sameRecord?: boolean;
};

export interface ConformanceCase {
  name: string;
  /** The fake's write routes the case covers, as `METHOD /path pattern` (see `routeName`). */
  routes: readonly string[];
  /** `tag` is unique to the run and the case, so seeded bytes never meet another run's. */
  run(plane: DataPlane, tag: string): Promise<CaseOutcome>;
  /** The intended outcome, or the part of it that the requirement states, for `toMatchObject`. */
  intended(tag: string): IntendedOutcome;
}

const OK: Answer = { status: 200, error: null };

const METADATA = "POST /data/records/([^/]+)/metadata";
const LABELS = "POST /data/labels";
const RETRACT = "POST /data/labels/retract";
const FILES = "POST /data/files";
const REGISTER = "POST /data/records";

/** A record id no plane holds. */
const UNKNOWN_ID = "0".repeat(26);

/** An album id as Photos makes one: 32 hex digits, unique to the tag. */
export function albumId(tag: string, n: number): string {
  return createHash("sha256").update(`${tag}/${n}`).digest("hex").slice(0, 32);
}

async function answer(res: Response): Promise<Answer> {
  const body = (await res.json().catch(() => ({}))) as { error?: unknown; deduped?: unknown };
  return {
    status: res.status,
    error: typeof body.error === "string" ? body.error : null,
    ...(body.deduped === undefined ? {} : { deduped: body.deduped === true }),
  };
}

function post(plane: DataPlane, path: string, body: unknown): Promise<Response> {
  return plane.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Upload a small JPEG unique to `tag` and register it, as Photos registers a photo. */
async function upload(plane: DataPlane, tag: string): Promise<{ answers: Answer[]; id: string | null }> {
  const bytes = await jpegWithExif({ make: "Conformance", model: tag, size: 8 });
  const stored = await plane.fetch("/data/files?type=image/jpeg", {
    method: "POST",
    headers: { "Content-Type": "image/jpeg" },
    body: new Uint8Array(bytes),
  });
  const storedAnswer = await answer(stored.clone());
  const { contentHash, sizeBytes } = (await stored.json()) as { contentHash: string; sizeBytes: number };
  const registered = await post(plane, "/data/records", {
    type: "image/jpeg",
    contentType: "image/jpeg",
    contentHash,
    sizeBytes,
    fileName: `${tag}.jpg`,
  });
  const registeredAnswer = await answer(registered.clone());
  const { record } = (await registered.json()) as { record?: { id: string } };
  return { answers: [storedAnswer, registeredAnswer], id: record?.id ?? null };
}

async function seed(plane: DataPlane, tag: string): Promise<string> {
  const { answers, id } = await upload(plane, tag);
  if (!id) throw new Error(`seeding failed: ${JSON.stringify(answers)}`);
  return id;
}

async function updatedAt(plane: DataPlane, id: string): Promise<string> {
  const res = await plane.fetch(`/data/records/${id}`);
  if (!res.ok) throw new Error(`reading ${id} → ${res.status}`);
  return ((await res.json()) as { record: { updated_at: string } }).record.updated_at;
}

/** The record's state after a write, measured from `before`, its `updated_at` before the write. */
async function stateOf(plane: DataPlane, id: string, before: string): Promise<RecordState> {
  const res = await plane.fetch(`/data/records/${id}?include=labels`);
  const { record } = (await res.json()) as {
    record: { updated_at: string; labels?: Array<{ app_id: string; key: string; value: string }> };
  };
  const cursor = new Date(Date.parse(before) + 1).toISOString();
  const listed = await plane.fetch(`/data/records?updated_after=${encodeURIComponent(cursor)}&limit=1000`);
  const { records } = (await listed.json()) as { records: Array<{ id: string }> };
  const fromOwnTime = await plane.fetch(`/data/records?updated_after=${encodeURIComponent(before)}&limit=1000`);
  const { records: atOwnTime } = (await fromOwnTime.json()) as { records: Array<{ id: string }> };
  return {
    updatedAtMoved: record.updated_at !== before,
    listedAfterCursor: records.some((r) => r.id === id),
    listedAtOwnTime: atOwnTime.some((r) => r.id === id),
    albums: (record.labels ?? [])
      .filter((l) => l.app_id === "photos" && l.key === "album")
      .map((l) => l.value)
      .sort(),
  };
}

function labels(id: string, values: readonly string[]) {
  return { labels: values.map((value) => ({ recordId: id, key: "album", value })) };
}

export const CASES: readonly ConformanceCase[] = [
  {
    name: "a metadata write moves the record's updated_at, so the next updated-after read returns the record",
    routes: [METADATA],
    async run(plane, tag) {
      const id = await seed(plane, tag);
      const before = await updatedAt(plane, id);
      const write = await post(plane, `/data/records/${id}/metadata`, {
        typeId: "image",
        metadata: { width: 8, height: 8 },
      });
      return { answers: [await answer(write)], record: await stateOf(plane, id, before) };
    },
    intended: () => ({ answers: [OK], record: { updatedAtMoved: true, listedAfterCursor: true, albums: [] } }),
  },
  {
    name: "a label write leaves the record's updated_at unchanged",
    routes: [LABELS],
    async run(plane, tag) {
      const id = await seed(plane, tag);
      const before = await updatedAt(plane, id);
      const write = await post(plane, "/data/labels", labels(id, [albumId(tag, 1)]));
      return { answers: [await answer(write)], record: await stateOf(plane, id, before) };
    },
    intended: (tag) => ({
      answers: [OK],
      record: { updatedAtMoved: false, listedAtOwnTime: true, albums: [albumId(tag, 1)] },
    }),
  },
  {
    name: "a label write that would give a record a 33rd value for one key fails whole with InvalidLabelWrite",
    routes: [LABELS],
    async run(plane, tag) {
      const id = await seed(plane, tag);
      const before = await updatedAt(plane, id);
      const full = Array.from({ length: 32 }, (_, n) => albumId(tag, n));
      const first = await post(plane, "/data/labels", labels(id, full));
      const past = await post(plane, "/data/labels", labels(id, [albumId(tag, 32), albumId(tag, 33)]));
      return { answers: [await answer(first), await answer(past)], record: await stateOf(plane, id, before) };
    },
    intended: (tag) => ({
      answers: [OK, { status: 400, error: "InvalidLabelWrite" }],
      record: {
        updatedAtMoved: false,
        albums: Array.from({ length: 32 }, (_, n) => albumId(tag, n)).sort(),
      },
    }),
  },
  {
    name: "registering the same bytes under the same name again answers the existing record with deduped",
    routes: [FILES, REGISTER],
    async run(plane, tag) {
      const first = await upload(plane, tag);
      const again = await upload(plane, tag);
      return {
        answers: [...first.answers, ...again.answers],
        sameRecord: first.id !== null && first.id === again.id,
      };
    },
    intended: () => ({ answers: [OK, OK, OK, { ...OK, deduped: true }], sameRecord: true }),
  },
  {
    name: "a metadata write to a record that does not exist answers not found",
    routes: [METADATA],
    async run(plane) {
      const write = await post(plane, `/data/records/${UNKNOWN_ID}/metadata`, {
        typeId: "image",
        metadata: { width: 8, height: 8 },
      });
      return { answers: [await answer(write)] };
    },
    intended: () => ({ answers: [{ status: 404, error: "Record not found" }] }),
  },
  {
    name: "a label write to a record that does not exist is refused with InvalidLabelWrite",
    routes: [LABELS],
    async run(plane, tag) {
      const write = await post(plane, "/data/labels", labels(UNKNOWN_ID, [albumId(tag, 1)]));
      return { answers: [await answer(write)] };
    },
    intended: () => ({ answers: [{ status: 400, error: "InvalidLabelWrite" }] }),
  },
  {
    name: "a label retraction removes the value and leaves the record's updated_at unchanged",
    routes: [RETRACT],
    async run(plane, tag) {
      const id = await seed(plane, tag);
      const before = await updatedAt(plane, id);
      const add = await post(plane, "/data/labels", labels(id, [albumId(tag, 1), albumId(tag, 2)]));
      const retract = await post(plane, "/data/labels/retract", labels(id, [albumId(tag, 1)]));
      return { answers: [await answer(add), await answer(retract)], record: await stateOf(plane, id, before) };
    },
    intended: (tag) => ({
      answers: [OK, OK],
      record: { updatedAtMoved: false, albums: [albumId(tag, 2)] },
    }),
  },
];
