import { authorizePhotosRoute, withRefreshedSession, type AuthorizedPhotosFetch } from "@/lib/photos-route-server";
import { libraryAddress } from "@/lib/library-address";
import {
  albumsFromRows,
  chunk,
  isAlbumId,
  isDeletedAlbumRow,
  newAlbumId,
  normalizeAlbumTitle,
  type AlbumRow,
} from "@/photos-lib/albums";
import { PHOTOS_LABEL_KEYS } from "@/photos-lib/labels";
import type { SignedFetchInit } from "@starkeep/app-client";

/**
 * Photos' album routes. The browser sees albums and members; the table name,
 * its row shape and the label key stay internal to this app.
 *
 *   GET    /api/albums                      every live album, and the ids of the deleted ones
 *   POST   /api/albums           { title }  create one
 *   PATCH  /api/albums/:id       { title?, coverRecordId? }
 *   DELETE /api/albums/:id                  mark it deleted, then retract every member
 *   POST   /api/albums/:id/members         { add?: ids, remove?: ids }
 *
 * The album row lives in Photos' syncable `albums` table, through
 * `/app-data/db/albums`; membership is the `photos/album` label on each
 * original, through `/data/labels` and `/data/labels/retract`. Both are
 * local-first: on the desktop they write the local data server and sync
 * later, so albums work offline.
 *
 * A deleted album keeps its row with `deleted` set, rather than losing it,
 * so a device that syncs later learns the album is gone instead of bringing
 * it back. Deleting an album never deletes a photo.
 *
 * An error answer holds one sentence for the member. The data server's own
 * answer goes to Photos' log.
 */

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

/** The pauses before a request that a busy data server turned away runs again. */
const BUSY_RETRY_MS = [300, 900];

/**
 * Ask the data server, and ask again while it is too busy to answer: the cloud
 * turns requests away when many run at once. Every request here may run twice,
 * because each one names the state it wants.
 */
async function ask(authorized: AuthorizedPhotosFetch, path: string, init?: SignedFetchInit): Promise<Response> {
  for (const pause of BUSY_RETRY_MS) {
    const res = await authorized.fetch(path, init);
    if (res.status !== 429 && res.status !== 503) return res;
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
  return authorized.fetch(path, init);
}

function send(
  authorized: AuthorizedPhotosFetch,
  method: "POST" | "PATCH",
  path: string,
  body: unknown,
): Promise<Response> {
  return ask(authorized, path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Answer with `said`, the member's sentence, and log what the data server said. */
async function upstreamError(res: Response, said: string): Promise<Response> {
  const text = await res.text().catch(() => "");
  console.error(`[photos-albums] ${said} The data server answered ${res.status}: ${text}`);
  return Response.json({ error: said }, { status: 502 });
}

/**
 * The data server's largest page. A read helper pages up to it until the
 * server has no more.
 */
const PAGE_LIMIT = 500;

/**
 * A read's outcome: the rows, or the error to answer with. Tagged rather than
 * checked with `instanceof Response`, because `@hono/node-server` replaces the
 * global `Response` locally and `Response.json` then builds an object that
 * fails that check.
 */
type Read<T> = { ok: true; value: T } | { ok: false; error: Response };

/** The rows of every album. The cloud leaves the deleted albums out of a view, and sets the size of its pages. */
async function readAlbumRows(authorized: AuthorizedPhotosFetch, viewId: string | null): Promise<Read<AlbumRow[]>> {
  const rows: AlbumRow[] = [];
  let pageToken: string | null = null;
  do {
    const params = new URLSearchParams(viewId === null ? { limit: String(PAGE_LIMIT) } : {});
    if (pageToken) params.set("page_token", pageToken);
    const table = viewId === null ? "/app-data/db/albums" : `${libraryAddress(viewId)}/app-rows/albums`;
    const res = await ask(authorized, `${table}?${params.toString()}`);
    // The page of a view needs the cloud's own answer when the view has ended.
    if (viewId !== null && res.status === 404) {
      return { ok: false, error: Response.json(await res.json().catch(() => ({})), { status: 404 }) };
    }
    if (!res.ok) return { ok: false, error: await upstreamError(res, "The albums couldn't be read.") };
    const page = (await res.json()) as { rows?: AlbumRow[]; page_token?: string | null };
    rows.push(...(page.rows ?? []));
    pageToken = page.page_token ?? null;
  } while (pageToken);
  return { ok: true, value: rows };
}

/**
 * Change some columns of an album's row and leave the others as they are, so
 * two devices that change different things both keep their change.
 *
 * Never a `POST` with part of a row: the database checks the columns that must
 * hold a value before it looks for the existing row, and refuses the write.
 */
function patchAlbumRow(
  authorized: AuthorizedPhotosFetch,
  id: string,
  patch: Partial<Record<"title" | "cover_record_id" | "deleted", unknown>>,
): Promise<Response> {
  return send(authorized, "PATCH", "/app-data/db/albums", { where: { album_id: id }, patch });
}

/** `viewId` names another member's library, and null the own one. */
export async function GET(req: Request, viewId: string | null = null): Promise<Response> {
  const authorized = await authorizePhotosRoute(req);
  if (authorized instanceof Response) return authorized;
  const rows = await readAlbumRows(authorized, viewId);
  if (!rows.ok) return rows.error;
  return withRefreshedSession(
    Response.json({
      albums: albumsFromRows(rows.value),
      deletedIds: rows.value.filter(isDeletedAlbumRow).map((row) => row.album_id).filter(isAlbumId),
    }),
    authorized.refreshedCookie,
  );
}

export async function POST(req: Request): Promise<Response> {
  const authorized = await authorizePhotosRoute(req);
  if (authorized instanceof Response) return authorized;
  const body = (await req.json().catch(() => null)) as { title?: unknown } | null;
  const title = normalizeAlbumTitle(body?.title);
  if (title === null) return badRequest("title must be 1 to 200 characters");
  const album = { id: newAlbumId(), title, coverRecordId: null, createdAtMs: Date.now() };
  const res = await send(authorized, "POST", "/app-data/db/albums", {
    row: {
      album_id: album.id,
      title,
      cover_record_id: null,
      created_at_ms: album.createdAtMs,
      deleted: false,
    },
  });
  if (!res.ok) return upstreamError(res, "The album couldn't be saved.");
  return withRefreshedSession(Response.json({ album }, { status: 201 }), authorized.refreshedCookie);
}

export async function PATCH(req: Request, id: string): Promise<Response> {
  if (!isAlbumId(id)) return badRequest("Not an album id");
  const authorized = await authorizePhotosRoute(req);
  if (authorized instanceof Response) return authorized;
  const body = (await req.json().catch(() => null)) as {
    title?: unknown;
    coverRecordId?: unknown;
  } | null;
  if (!body) return badRequest("Body is not JSON");
  const patch: Parameters<typeof patchAlbumRow>[2] = {};
  if (body.title !== undefined) {
    const title = normalizeAlbumTitle(body.title);
    if (title === null) return badRequest("title must be 1 to 200 characters");
    patch.title = title;
  }
  if (body.coverRecordId !== undefined) {
    if (body.coverRecordId !== null && typeof body.coverRecordId !== "string") {
      return badRequest("coverRecordId must be a record id or null");
    }
    patch.cover_record_id = body.coverRecordId;
  }
  if (Object.keys(patch).length === 0) return badRequest("Nothing to change");
  const res = await patchAlbumRow(authorized, id, patch);
  if (!res.ok) {
    return upstreamError(res, "title" in patch ? "The album couldn't be renamed." : "The cover couldn't be set.");
  }
  return withRefreshedSession(Response.json({ ok: true }), authorized.refreshedCookie);
}

/** For the log only: the member's album is gone. */
const LABELS_LEFT = "Some photos keep the label of a deleted album.";

/** Every record carrying the label of a deleted album, from the reverse index, paged to the end. */
async function memberIds(authorized: AuthorizedPhotosFetch, id: string): Promise<Read<string[]>> {
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const params = new URLSearchParams({
      label: `photos/${PHOTOS_LABEL_KEYS.album}`,
      labelValue: id,
      limit: String(PAGE_LIMIT),
    });
    if (cursor) params.set("page_token", cursor);
    const res = await ask(authorized, `/data/records?${params.toString()}`);
    if (!res.ok) return { ok: false, error: await upstreamError(res, LABELS_LEFT) };
    const page = (await res.json()) as { records: Array<{ id: string }>; nextCursor?: string | null };
    for (const r of page.records) ids.push(r.id);
    cursor = page.nextCursor ?? null;
  } while (cursor);
  return { ok: true, value: ids };
}

async function changeMembers(
  authorized: AuthorizedPhotosFetch,
  id: string,
  path: "/data/labels" | "/data/labels/retract",
  recordIds: readonly string[],
  said: string,
): Promise<Response | null> {
  for (const batch of chunk(recordIds)) {
    const res = await send(authorized, "POST", path, {
      labels: batch.map((recordId) => ({ recordId, key: PHOTOS_LABEL_KEYS.album, value: id })),
    });
    if (!res.ok) return upstreamError(res, said);
  }
  return null;
}

/**
 * The album counts as deleted once its row says so, so the row goes first and
 * alone decides the answer. Until then a failure leaves the album with its
 * photos. After it, a failure leaves the album's label on the photos. No view
 * shows the label, but it counts toward the albums a photo may join (STA-379).
 */
export async function DELETE(req: Request, id: string): Promise<Response> {
  if (!isAlbumId(id)) return badRequest("Not an album id");
  const authorized = await authorizePhotosRoute(req);
  if (authorized instanceof Response) return authorized;
  const res = await patchAlbumRow(authorized, id, { deleted: true });
  if (!res.ok) return upstreamError(res, "The album couldn't be deleted.");
  const ids = await memberIds(authorized, id);
  if (ids.ok) await changeMembers(authorized, id, "/data/labels/retract", ids.value, LABELS_LEFT);
  return withRefreshedSession(Response.json({ deleted: id }), authorized.refreshedCookie);
}

const NOT_CHANGED = "The album couldn't be changed.";

function recordIdList(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || v.length === 0)) return null;
  return [...new Set(value as string[])];
}

export async function POST_MEMBERS(req: Request, id: string): Promise<Response> {
  if (!isAlbumId(id)) return badRequest("Not an album id");
  const authorized = await authorizePhotosRoute(req);
  if (authorized instanceof Response) return authorized;
  const body = (await req.json().catch(() => null)) as { add?: unknown; remove?: unknown } | null;
  const add = recordIdList(body?.add);
  const remove = recordIdList(body?.remove);
  if (add === null || remove === null) return badRequest("add and remove must be lists of record ids");
  if (add.length === 0 && remove.length === 0) return badRequest("Nothing to change");
  const addFailed = await changeMembers(authorized, id, "/data/labels", add, NOT_CHANGED);
  if (addFailed) return addFailed;
  const removeFailed = await changeMembers(authorized, id, "/data/labels/retract", remove, NOT_CHANGED);
  if (removeFailed) return removeFailed;
  return withRefreshedSession(
    Response.json({ added: add.length, removed: remove.length }),
    authorized.refreshedCookie,
  );
}
