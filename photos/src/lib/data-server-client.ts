import { AppNotAllowedError, refusalSentence, ViewEndedError } from "./app-refusal";
import { fetchWithSession, resolveDataSource } from "./data-client";
import { withBasePath } from "./base-path";
import { libraryAddress } from "./library-address";
import { starkeepTypeFromFilename } from "./file-extension";
import { extractExif } from "../photos-lib/metadata/exif-reader";
import { exifColumnFacts } from "../photos-lib/metadata/exif-generator";
import type { RenditionChoice } from "../photos-lib/rendition-resolution";
import type { RenditionPolicies } from "../photos-lib/rendition-policy";

export interface PhotoRecord {
  id: string;
  type: string;
  /** Advisory MIME. Folder-watched local files intentionally store null. */
  mime_type: string | null;
  size_bytes: number;
  created_at: string;
  updated_at: string;
  sync_status: string;
  content_hash: string;
  object_storage_key: string;
  original_filename: string | null;
  parent_id: string | null;
  /**
   * Per-category metadata (dimensions, EXIF, …) embedded by the data server
   * when the list is fetched with ?include=metadata. `undefined` when the field
   * wasn't requested; `null` when requested but the record has no metadata row
   * yet (e.g. bytes ingested by a path that doesn't extract metadata, pending
   * backfill).
   */
  metadata?: PhotoMetadataRow | null;
  /**
   * Renditions the server resolved for this record, keyed by the pixel size
   * that was requested (`?variant=…&variantLongEdge=400,1280`).
   *
   * Absent unless asked for. The client asks in pixels and looks up what it
   * asked for — the *classes* these came from are never named on the wire in
   * either direction.
   */
  variants?: Record<
    string,
    { id: string; type: string; object_storage_key: string; width: number; height: number; long_edge: number; url?: string }
  >;
  video_renditions?: Record<
    string,
    {
      poster?: VideoRenditionEntry;
      playback?: VideoRenditionEntry;
    }
  >;
  /**
   * Cross-app labels, embedded when the list is fetched with
   * `?include=labels`. `undefined` when not requested; `[]` when requested and
   * no app has labelled the record — absence of labels is an empty set, not an
   * unknown, which is the opposite of `metadata` above.
   *
   * Includes *every* app's labels on the record, not just Photos'. Any app
   * that can read the type sees them all.
   */
  labels?: PhotoLabel[];
  /**
   * Per requested size: the rung this record should have and what to paint
   * meanwhile, resolved by Photos' own list route against the ladder.
   *
   * Stills only. See `AppImage.renditions` for why video keeps `variants`.
   */
  renditions?: Record<string, RenditionChoice>;
}

export interface VideoRenditionEntry {
  id: string;
  type: string;
  label_value: string;
  object_storage_key: string;
  width: number;
  height: number;
  long_edge: number;
  available_here: boolean;
  url?: string;
}

/**
 * One cross-app label on a record, as the data server renders it.
 *
 * One row per `(record, app, key, value)` — a key is set-valued, so the same
 * `app_id`/`key` can appear more than once in a record's `labels` with different
 * values. Code that reaches for `.find()` on a key is assuming otherwise.
 */
export interface PhotoLabel {
  app_id: string;
  key: string;
  /** Never null: a bare flag (`thumbnail`, `crop`) is the empty string. */
  value: string;
  /** Wire/UI rendering of `<app_id>/<key>`; storage has no such string. */
  label: string;
}

/**
 * Image metadata row returned alongside a PhotoRecord (mirrors the columns
 * on common_data_record_image_metadata).
 */
export interface PhotoMetadataRow {
  recordId: string;
  width?: number;
  height?: number;
  captured_at?: string | null;
  camera_make?: string | null;
  camera_model?: string | null;
  f_number?: number | null;
  exposure_time?: string | null;
  iso?: number | null;
  lens_model?: string | null;
  gps_lat?: number | null;
  gps_lon?: number | null;
  orientation?: number | null;
  /**
   * Whether this file's header carries any EXIF. Null means nobody has looked;
   * false means a full reader looked and found none.
   */
  exif_present?: boolean | null;
  /** Base64 ThumbHash — the inline, zero-request placeholder. */
  thumb_hash?: string | null;
}

// Statuses that mean the request was shed before our handler ever ran (API
// Gateway / Lambda throttling), so retrying is safe for any method — the
// server never saw the request. Anything else (4xx, 500) reflects an actual
// handler outcome and is not retried.
const RETRYABLE_STATUSES = new Set([429, 503]);
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 300;
const RETRY_CAP_MS = 4000;

/**
 * Backoff for retry `attempt` (0-based): full jitter, uniform in
 * [0, min(cap, base * 2^attempt)]. A numeric Retry-After header (seconds)
 * overrides the jitter, still capped.
 */
export function retryDelayMs(attempt: number, retryAfterHeader?: string | null): number {
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, RETRY_CAP_MS);
    }
  }
  return Math.random() * Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** attempt);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function request<T>(
  path: string,
  source: { baseUrl: string; headers: Record<string, string> },
  options?: RequestInit,
): Promise<T> {
  const method = options?.method ?? "GET";
  const url = `${source.baseUrl}${path}`;
  const hasAuth = !!source.headers["Authorization"];
  console.debug(`[data-server-client] ${method} ${url} (auth: ${hasAuth})`);

  let res: Response;
  for (let attempt = 0; ; attempt++) {
    try {
      // fetchWithSession, not fetch: every one of these goes same-origin
      // through /api/local-data, so an `sk_token` that expired mid-session
      // makes the gateway refuse the whole data plane at once. Recovering
      // there turns an hour-old tab from a grid of red status codes back into
      // a working page without a reload.
      res = await fetchWithSession(url, {
        ...options,
        headers: { ...source.headers, ...options?.headers },
      });
    } catch (err) {
      console.error(`[data-server-client] ${method} ${url} — network error:`, err);
      throw err;
    }
    if (res.ok || !RETRYABLE_STATUSES.has(res.status) || attempt >= MAX_RETRIES) break;
    const delay = retryDelayMs(attempt, res.headers?.get?.("retry-after"));
    console.warn(
      `[data-server-client] ${method} ${url} → ${res.status} (throttled), retry ${attempt + 1}/${MAX_RETRIES} in ${Math.round(delay)}ms`,
    );
    await sleep(delay);
  }

  console.debug(`[data-server-client] ${method} ${url} → ${res.status}`);
  if (!res.ok) {
    let message = res.statusText;
    let rawBody = "";
    try {
      rawBody = await res.text();
      const parsed = JSON.parse(rawBody) as { error?: string };
      if (parsed.error) message = parsed.error;
    } catch {}
    const refusal = refusalSentence(res.status, rawBody);
    if (refusal !== null) throw new AppNotAllowedError(refusal);
    console.error(`[data-server-client] ${method} ${url} → ${res.status}:`, message, rawBody ? `(body: ${rawBody.slice(0, 500)})` : "");
    throw new Error(`Data server ${method} ${path} → ${res.status}: ${message}`);
  }
  return res.json() as Promise<T>;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export async function addPhotoFromPath(
  _filePath: string,
  fileBytes: Uint8Array,
  mimeType: string,
  fileName: string,
): Promise<{ record: PhotoRecord; deduped: boolean }> {
  const source = await resolveDataSource();

  // Upload via presigned S3 PUT, then register by content hash — bypasses the
  // API Gateway ~7 MB cap on inline JSON bodies. This is the canonical
  // client-side add-photo flow.
  const contentHash = await sha256Hex(fileBytes);

  const presign = await request<{
    url: string;
    checksumSha256?: string;
    storageClass?: string;
    tagging?: Record<string, string>;
  }>("/files/presign", source, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      // The data server builds the key from the category and the hash, under
      // the user it acts for, which the browser never needs to know.
      type: "image",
      contentHash,
      contentType: mimeType,
      // No retrieval intent: the platform decides and performs archiving, once
      // the original's canonical stand-in is in the cloud and no app advises
      // against it. An upload declares nothing about it.
    }),
  });

  const s3Res = await fetch(presign.url, {
    method: "PUT",
    headers: {
      "Content-Type": mimeType,
      // Mandatory when present: each is inside the signature, so dropping one
      // fails the request rather than uploading something unverified, untiered
      // or untagged.
      ...(presign.checksumSha256 ? { "x-amz-checksum-sha256": presign.checksumSha256 } : {}),
      ...(presign.storageClass ? { "x-amz-storage-class": presign.storageClass } : {}),
      ...(presign.tagging && Object.keys(presign.tagging).length > 0
        ? {
            "x-amz-tagging": Object.entries(presign.tagging)
              .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
              .join("&"),
          }
        : {}),
    },
    body: fileBytes as unknown as BodyInit,
  });
  if (!s3Res.ok) {
    throw new Error(`S3 PUT failed: ${s3Res.status} ${s3Res.statusText}`);
  }

  // Dimensions and EXIF, read in the browser — dimensions via
  // createImageBitmap, EXIF via exifr — before the record is registered, so
  // the original's fidelity rides the registration: the platform needs it to
  // decide whether this photo archives behind a canonical stand-in, and the
  // app that writes an original reports it when it knows it. Best-effort: a
  // format the browser cannot decode leaves the value for the first stand-in
  // to report.
  let metadata: Record<string, unknown> | null = null;
  try {
    metadata = await extractImageMetadata(fileBytes, mimeType);
  } catch (err) {
    console.warn("[data-server-client] image metadata read failed:", err);
  }
  // Only a still's fidelity is its long edge; a video's is its bitrate, which
  // the derivation reports once it has probed the file.
  const isImage = starkeepTypeFromFilename(fileName).startsWith("image/");
  const longEdge = isImage ? Math.max(Number(metadata?.width ?? 0), Number(metadata?.height ?? 0)) : 0;

  const result = await request<{ record: PhotoRecord; deduped?: boolean }>("/data/records", source, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: starkeepTypeFromFilename(fileName),
      fileName,
      contentType: mimeType,
      contentHash,
      sizeBytes: fileBytes.byteLength,
      ...(longEdge > 0 ? { fidelity: longEdge } : {}),
    }),
  });

  // Write EXIF + dimensions into the shared image metadata table. Without this
  // the mounted UI's uploads carried no width/height/EXIF (the metadataWrite
  // the manifest requests). Best-effort: a metadata failure must not fail the
  // upload (the record + bytes are durable).
  try {
    if (!metadata) throw new Error("no metadata was read");
    await request(`/data/records/${result.record.id}/metadata`, source, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ typeId: "image", metadata }),
    });
  } catch (err) {
    console.warn("[data-server-client] image metadata write failed:", err);
  }

  return { record: result.record, deduped: result.deduped === true };
}

/**
 * Extract image dimensions + EXIF in the browser and map them to the
 * common_data_record_image_metadata columns. Null/undefined fields are omitted so
 * the row only carries what was actually read.
 */
async function extractImageMetadata(
  fileBytes: Uint8Array,
  mimeType: string,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};

  // Dimensions via createImageBitmap (browser-native decode). Best-effort:
  // formats the browser can't decode (some HEIC) just yield no width/height.
  try {
    const blob = new Blob([fileBytes as unknown as BlobPart], { type: mimeType });
    const bitmap = await createImageBitmap(blob);
    out.width = bitmap.width;
    out.height = bitmap.height;
    bitmap.close();
  } catch {
    /* leave width/height unset */
  }

  Object.assign(out, exifColumnFacts(await extractExif(fileBytes)));
  return out;
}

/**
 * The library view is fetched from Photos' own list route, not from the generic
 * data-plane proxy.
 *
 * Both go to the same place — every data-plane call is signed server-side by
 * this app and forwarded to whichever data server the deployment configured —
 * so this is not an extra hop. The route returns base records and the current
 * server-owned threshold policies. Renditions are resolved separately for
 * measured, near-visible targets.
 */
function libraryQuery(extra = ""): string {
  return `/api/photos/library${extra ? `?${extra.replace(/^&/, "")}` : ""}`;
}

let latestLibraryPolicies: RenditionPolicies | null = null;

export function getLatestLibraryPolicies(): RenditionPolicies | null {
  return latestLibraryPolicies;
}

// No `type` filter: a type-less query is server-scoped to the app's granted
// types, which for Photos are the seventeen image types **and nine video
// types** — so this returns every photograph and clip the app can see in one
// request, rather than a single hardcoded type.
//
// The videos are not an oversight to be filtered out later. The manifest states
// why it grants them: "a phone camera roll is photos and clips together, and a
// library that showed only half of it would not be a library." Photos handles
// them throughout, from the video ladder to the viewer's `VideoPlayer`, and a
// reader who believed this call returned only stills would not expect one.
//
// One page, in the library's order. `cursor` continues after the last photo of
// an earlier page, by that photo's place in the order and not by a count, so a
// photo that arrives or goes in between shifts nothing.
//
// Here and below, `viewId` names another member's library, and null the own one.
export async function listPhotos(cursor?: string, viewId: string | null = null): Promise<PhotoPage> {
  // Only the first page needs to know where the check for changes starts.
  return readPage(viewId, cursor === undefined ? "newest_change=1" : `cursor=${encodeURIComponent(cursor)}`);
}

export interface PhotoPage {
  records: PhotoRecord[];
  /** Where the next page starts, or null after the last one. */
  nextCursor: string | null;
  /** With a first page: the value that the first check for changes asks with. */
  since?: string;
  /**
   * With a first page from a data server too old for `since`: the time of the
   * library's newest change, or null when the server did not say.
   */
  newestChange?: string | null;
}

/** One page of the photos that are in any album. A photo comes once per album. */
export async function listAlbumPhotos(cursor?: string, viewId: string | null = null): Promise<PhotoPage> {
  return readPage(viewId, `albums=only${cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`}`);
}

/** One photo with everything a page would say about it, or null when the library does not hold it. */
export async function findPhoto(id: string, viewId: string | null = null): Promise<PhotoRecord | null> {
  return (await readPage(viewId, `id=${encodeURIComponent(id)}`)).records[0] ?? null;
}

async function readPage(viewId: string | null, query: string): Promise<PhotoPage> {
  const result = await requestLibrary<{
    records: PhotoRecord[];
    nextCursor?: string | null;
    since?: string;
    newestChange?: string | null;
    policies: RenditionPolicies;
  }>(viewId, libraryQuery(query));
  latestLibraryPolicies = result.policies;
  return {
    records: result.records,
    nextCursor: result.nextCursor ?? null,
    since: result.since,
    newestChange: result.newestChange,
  };
}

/** Every change since a value that the data server handed out. */
export interface PhotoChanges {
  records: PhotoRecord[];
  /** The ids of the deleted photos. */
  deleted: string[];
  hasMore: boolean;
  /** The value to ask with next. */
  next: string;
}

/**
 * One answer of the changes since `since`, late ones included. Fails with a
 * {@link RequestFailedError} of status 404 on an older data server, and of
 * status 400 for a value that the server cannot continue from.
 */
export async function listChanges(since: string, viewId: string | null = null): Promise<PhotoChanges> {
  const { policies, ...changes } = await requestLibrary<PhotoChanges & { policies: RenditionPolicies }>(
    viewId,
    "/api/photos/library/changes",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ since }) },
  );
  latestLibraryPolicies = policies;
  return changes;
}

/**
 * One page of the delta, for a data server too old for {@link listChanges}, with
 * the server's own "there is more" answer.
 *
 * `hasMore` is returned rather than dropped because the caller's watermark is
 * the maximum `updated_at` of what it received. The route cuts this page in
 * `updated_at` order so that maximum is a correct watermark, and the remainder
 * sorts above it — but only a caller that keeps asking collects the remainder
 * inside one tick instead of one page per poll interval. See `checkByTimes` in
 * `usePhotoFreshness.ts`.
 */
export async function listPhotosSince(
  updatedAfter: string,
): Promise<{ records: PhotoRecord[]; hasMore: boolean }> {
  const result = await requestOwnApi<{
    records: PhotoRecord[];
    hasMore?: boolean;
    policies: RenditionPolicies;
  }>(libraryQuery(`updated_after=${encodeURIComponent(updatedAfter)}`));
  latestLibraryPolicies = result.policies;
  return { records: result.records, hasMore: result.hasMore === true };
}

/**
 * One page of the records tombstoned since `updatedAfter`, in `updated_at`
 * order, so the caller can walk it with the same watermark rule as
 * {@link listPhotosSince}. A record's `updated_at` here is its deletion time.
 */
export async function listDeletedPhotosSince(
  updatedAfter: string,
): Promise<{ records: Array<{ id: string; updated_at: string }>; hasMore: boolean }> {
  const result = await requestOwnApi<{
    records: Array<{ id: string; updated_at: string }>;
    hasMore?: boolean;
  }>(libraryQuery(`updated_after=${encodeURIComponent(updatedAfter)}&deleted=only`));
  return { records: result.records, hasMore: result.hasMore === true };
}

/** A route of Photos answered with a failure. */
export class RequestFailedError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Fetch one of Photos' own Next routes, same-origin.
 *
 * `withBasePath` is not optional: in the cloud the SPA is mounted under
 * `/apps/photos`, and a bare absolute path misses the app entirely and 404s at
 * the gateway. Locally the prefix is empty and this is a no-op.
 */
export async function requestOwnApi<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetchWithSession(withBasePath(path), init);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const refusal = refusalSentence(res.status, body);
    if (refusal !== null) throw new AppNotAllowedError(refusal);
    throw new RequestFailedError(res.status, `${path} failed: ${res.status} ${body}`);
  }
  return (await res.json()) as T;
}

/**
 * {@link requestOwnApi} for a read that the own library and a view both have.
 * `path` is the own library's. A view has the same reads below its own address,
 * and answers 404 once it no longer opens.
 */
export async function requestLibrary<T>(viewId: string | null, path: string, init?: RequestInit): Promise<T> {
  if (viewId === null) return requestOwnApi<T>(path, init);
  try {
    return await requestOwnApi<T>(path.replace(/^\/api\/(photos\/)?/, `/api/library-views/${viewId}/`), init);
  } catch (err) {
    throw err instanceof RequestFailedError && err.status === 404 ? new ViewEndedError() : err;
  }
}

/** The caption of one photo of a view, or null when it has none. */
export async function readViewedCaption(viewId: string, photoId: string): Promise<string | null> {
  const path = `/api/photos/captions/${encodeURIComponent(photoId)}`;
  return (await requestLibrary<{ caption: string | null }>(viewId, path)).caption;
}

/**
 * Delete one photograph.
 *
 * Through this app's own route rather than the data server's, because deleting a
 * photograph is two things: the common record, which the platform cascades, and this
 * app's `image_enriched` row, which it cannot know about. The route does both.
 *
 * The item is not destroyed. It becomes a tombstone the person can restore from
 * Drive's Trash for as long as the library keeps deleted items, and only then are
 * its files reclaimed.
 *
 * A rejection's message is user-facing: the viewer shows it where the person asked.
 */
export async function deletePhoto(id: string): Promise<void> {
  await requestOwnApi(`/api/photos/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function getPhotoFileUrl(id: string): Promise<string> {
  const source = await resolveDataSource();
  const result = await request<{ url: string }>(`/data/records/${id}/file-url`, source);
  return result.url;
}

/** Server-side batch cap; chunk client-side so callers can pass any count. */
export const FILE_URL_BATCH_MAX = 100;

/**
 * Resolve signed file URLs for many records in one round trip per chunk
 * (POST /data/records/file-urls) instead of one per record — the per-photo
 * file-url fan-out is what saturates the cloud Lambda concurrency pool.
 * Chunks run sequentially on purpose. Ids the server omitted (unknown,
 * unreadable, no file) are simply absent from the returned map.
 */
export async function getPhotoFileUrls(
  ids: readonly string[],
  viewId: string | null = null,
): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  const out = new Map<string, string>();
  if (unique.length === 0) return out;
  const source = await resolveDataSource();
  for (let i = 0; i < unique.length; i += FILE_URL_BATCH_MAX) {
    const chunk = unique.slice(i, i + FILE_URL_BATCH_MAX);
    const result = await request<{ urls: Record<string, { url: string }> }>(
      `${libraryAddress(viewId)}/records/file-urls`,
      source,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: chunk }),
      },
    );
    for (const [id, entry] of Object.entries(result.urls)) out.set(id, entry.url);
  }
  return out;
}

/**
 * Backfill the shared image metadata for a record whose header nobody has read.
 *
 * Records enter the system through paths that read part of the header or none
 * of it — the folder watcher extracts nothing by design, and photos-mobile
 * extracts a capture time and an orientation and stops there. This decodes the
 * stored bytes, runs the same extraction as upload, and writes the row.
 *
 * Always writes, because `exif_present` is a fact worth persisting even when it
 * is false: that is what stops the next viewer opening the same screenshot and
 * fetching its bytes again. Best-effort — any failure is swallowed by the
 * caller. Returns true when a row was written.
 */
export async function backfillImageMetadata(id: string, mimeType: string): Promise<boolean> {
  const source = await resolveDataSource();
  const { url } = await request<{ url: string }>(`/data/records/${id}/file-url`, source);
  const res = await fetch(url);
  if (!res.ok) return false;
  const bytes = new Uint8Array(await res.arrayBuffer());
  const metadata = await extractImageMetadata(bytes, mimeType || "image/jpeg");
  await request(`/data/records/${id}/metadata`, source, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ typeId: "image", metadata }),
  });
  return true;
}

export interface ImageEnriched {
  record_id?: string;
  caption?: string | null;
  title?: string | null;
  date_taken_override?: string | null;
}

export interface FileRef {
  key: string;
  contentHash: string;
  mimeType: string;
  sizeBytes: number;
}

export async function uploadFile(
  bytes: Uint8Array,
  mimeType: string,
  typeId: string,
): Promise<FileRef> {
  const source = await resolveDataSource();
  return request<FileRef>(`/data/files?type=${encodeURIComponent(typeId)}`, source, {
    method: "POST",
    headers: { "Content-Type": mimeType },
    body: bytes as unknown as BodyInit,
  });
}
