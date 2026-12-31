/**
 * The pictures that chats show for this person's public links, as the page
 * keeps them.
 *
 * A picture goes to the cloud with a new link, and again when the link should
 * show another photo. One check decides that, after every change by the member
 * and at each opening: read the links, sync, compare each link with the photo it
 * should show, and send what differs. The page never sends because another device sent, so two
 * devices cannot answer each other without end.
 *
 * A picture is an extra. Nothing here fails a link, and nothing here speaks to
 * the member: what goes wrong stands in the browser's log.
 */

import { albumIdsOf, linkPhotoOf } from "@starkeep/photos-albums";
import { compareCaptureOrder, type Album } from "@/photos-lib/client";
import type { LinkPicture } from "@/photos-lib/image-processing/link-picture";
import { listAlbums, updatePublicLink, type PublicLink } from "./albums-client";
import { withBasePath } from "./base-path";
import { fetchWithSession, getDataTarget, resolveAppApiSource } from "./data-client";
import { findPhotos, listAlbumPhotos, RequestFailedError, type PhotoRecord } from "./data-server-client";
import { photoRecordToAppImage } from "./photoRecordToAppImage";

/** What a link shows, and the photo that its picture shows now. */
type Shown = Pick<PublicLink, "albumId" | "photoId" | "preview">;

/** How long "Create link" waits for the picture. The link then goes out alone, and the picture follows. */
const NEW_LINK_PICTURE_MS = 5_000;

/** The pauses before a check tries again. After the last try, the next change or opening checks. */
const CHECK_RETRY_MS = [1_000, 5_000];

const log = (what: string, err: unknown) =>
  console.warn(`[link-pictures] ${what}: ${err instanceof Error ? err.message : String(err)}`);

/** Has Photos' server make the picture of a photo. Null when it has nothing to make one from. */
async function makePicture(photoId: string, signal?: AbortSignal): Promise<LinkPicture | null> {
  const source = await resolveAppApiSource();
  const res = await fetch(`${source.baseUrl}/api/link-picture`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...source.headers },
    body: JSON.stringify({ photoId }),
    signal,
  });
  if (!res.ok) throw new RequestFailedError(res.status, `no picture of ${photoId}: ${res.status}`);
  return ((await res.json()) as { picture: LinkPicture | null }).picture;
}

/** The ids that decide which photo a link shows, in all but the rarest case. */
function decidingIds({ albumId, photoId, preview }: Shown, albums: readonly Album[]): string[] {
  if (photoId !== null) return [photoId];
  const cover = albums.find((a) => a.id === albumId)?.coverRecordId;
  return [cover, preview?.recordId].filter((id): id is string => typeof id === "string");
}

/**
 * The albums as this device knows them now, read only when a link shows one. The
 * page's own list is as old as the page, and another device can have chosen a
 * cover since.
 */
async function albumsOf(links: ReadonlyArray<Pick<PublicLink, "albumId">>): Promise<readonly Album[]> {
  return links.some((link) => link.albumId !== null) ? (await listAlbums()).albums : [];
}

async function readPhotos(ids: readonly string[]): Promise<Map<string, PhotoRecord>> {
  return new Map((await findPhotos([...new Set(ids)])).map((record) => [record.id, record]));
}

/** An album's photos, the newest first, as its page shows them. */
async function albumPhotos(albumId: string): Promise<PhotoRecord[]> {
  const records: PhotoRecord[] = [];
  let cursor: string | undefined;
  do {
    const page = await listAlbumPhotos(cursor, albumId);
    records.push(...page.records);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return records
    .map((record) => ({ record, image: photoRecordToAppImage(record, record.metadata ?? null) }))
    .sort((a, b) => compareCaptureOrder(a.image, b.image))
    .map(({ record }) => record);
}

/**
 * The photo that a link should show, or null when it has none. `known` holds the
 * photos of {@link decidingIds} that exist. The album's list is read only when
 * neither its cover nor the photo shown now is in it.
 */
async function photoToShow(
  { albumId, photoId, preview }: Shown,
  albums: readonly Album[],
  known: ReadonlyMap<string, PhotoRecord>,
): Promise<PhotoRecord | null> {
  if (albumId === null) return known.get(photoId!) ?? null;
  const cover = albums.find((a) => a.id === albumId)?.coverRecordId ?? null;
  const shown = preview?.recordId ?? null;
  const members = [cover, shown]
    .map((id) => (id === null ? undefined : known.get(id)))
    .filter((r) => r !== undefined && albumIdsOf(r).includes(albumId)) as PhotoRecord[];
  return linkPhotoOf(cover, shown, members) ?? linkPhotoOf(cover, shown, await albumPhotos(albumId));
}

/** The picture for a link that the member creates now. Null when it, or the sync before it, is late or fails. Never throws. */
export async function pictureForNewLink(source: Pick<PublicLink, "albumId" | "photoId">): Promise<LinkPicture | null> {
  const limit = AbortSignal.timeout(NEW_LINK_PICTURE_MS);
  const late = new Promise<null>((resolve) => limit.addEventListener("abort", () => resolve(null)));
  const made = async () => {
    if (!(await syncRows(limit))) return null;
    if (source.photoId !== null) return makePicture(source.photoId, limit);
    const link = { ...source, preview: null };
    const albums = await albumsOf([link]);
    const photo = await photoToShow(link, albums, await readPhotos(decidingIds(link, albums)));
    return photo && !limit.aborted ? makePicture(photo.id, limit) : null;
  };
  return Promise.race([
    made().catch((err) => {
      log("the link goes out without its picture", err);
      return null;
    }),
    late,
  ]);
}

/** Whether the cloud takes a picture for the link. An older cloud names no preview, and would refuse one. */
function takesPicture(link: PublicLink): boolean {
  return link.preview !== undefined && (link.expiresAtMs === null || link.expiresAtMs > Date.now());
}

/** The links whose picture is not the one they should have, each with the photo to show. */
async function outdated(
  links: readonly PublicLink[],
  albums: readonly Album[],
): Promise<Array<{ link: PublicLink; photo: PhotoRecord | null }>> {
  const candidates = links.filter(
    (link) => takesPicture(link) && (link.albumId === null || albums.some((a) => a.id === link.albumId)),
  );
  if (candidates.length === 0) return [];
  const known = await readPhotos(candidates.flatMap((link) => decidingIds(link, albums)));
  const out: Array<{ link: PublicLink; photo: PhotoRecord | null }> = [];
  for (const link of candidates) {
    const photo = await photoToShow(link, albums, known);
    if (photo?.id !== link.preview?.recordId) out.push({ link, photo });
  }
  return out;
}

/** The status of the answer that failed a request. 0 when nothing answered. */
const statusOf = (err: unknown): number => (err instanceof RequestFailedError ? err.status : 0);

/**
 * Gives each of `links` its current picture, one after another. A picture that
 * fails leaves the other links their turn. Answers whether nothing is left for
 * another try.
 */
async function sendPictures(links: readonly PublicLink[]): Promise<boolean> {
  let done = true;
  for (const { link, photo } of await outdated(links, await albumsOf(links))) {
    let preview: LinkPicture | null = null;
    try {
      preview = photo && (await makePicture(photo.id));
    } catch (err) {
      log(`no new picture for link ${link.id}`, err);
      // Any other answer means that this device cannot make the picture.
      if ([0, 429, 503].includes(statusOf(err))) done = false;
      continue;
    }
    // Without a picture of the new photo the old one stays. Nobody can load
    // it once its photo has left the link.
    if (photo !== null && preview === null) continue;
    try {
      await updatePublicLink(link.id, { preview, seenPreviewVersion: link.preview?.version ?? null });
    } catch (err) {
      log(`link ${link.id} keeps its picture`, err);
      // 409: another device came first. Any other refusal is final, such as 404 for a link that the member stopped.
      const status = statusOf(err);
      if ([0, 409, 429].includes(status) || status >= 500) done = false;
    }
  }
  return done;
}

/** The channels that carry the photos with their albums, and the albums' covers. */
const SYNC_CHANNELS = ["starkeep-drive", "photos"];

/**
 * Brings this device every change that the cloud has, and answers whether it
 * could. A computer that slept knows the covers of last week and would put them
 * over the newer ones. The sync waits for no file, because an upload can take
 * hours. A paused computer answers that its rows are not complete.
 */
async function syncRows(signal?: AbortSignal): Promise<boolean> {
  if ((await getDataTarget()).kind === "remote") return true;
  const res = await fetchWithSession(withBasePath("/api/local-data/sync/now?rows_only=1"), { method: "POST", signal });
  if (!res.ok) throw new Error(`the sync answered ${res.status}`);
  const { perApp } = (await res.json()) as { perApp: Array<{ appId: string; rowsComplete: boolean }> };
  return SYNC_CHANNELS.every((id) => perApp.some((channel) => channel.appId === id && channel.rowsComplete));
}

/** Reads the links that a check concerns, or answers null when the cloud gives no list. */
type ReadLinks = () => Promise<readonly PublicLink[] | null>;

/**
 * One try of a check. Answers whether nothing is left for another one.
 *
 * It reads the links before it syncs. A device sends its cover to the cloud
 * before its picture, so the sync brings the cover of every picture in `links`,
 * and the cloud refuses to replace a picture that came later.
 */
async function tryCheck(read: ReadLinks): Promise<boolean> {
  const links = await read();
  if (links === null) return false;
  if (!links.some(takesPicture)) return true;
  return (await syncRows()) && (await sendPictures(links));
}

/**
 * Brings the pictures of the links that `read` answers up to date. Whatever
 * stops a try, the next one begins at the start. Without a link the check costs
 * the one read. Never throws.
 */
export async function checkLinkPictures(read: ReadLinks): Promise<void> {
  for (const pause of [...CHECK_RETRY_MS, null]) {
    const done = await tryCheck(read).catch((err) => {
      log("the pictures stay as they are", err);
      return false;
    });
    if (done || pause === null) return;
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
}

/**
 * Whether every link shows the photo that it should, as far as this device
 * knows. Costs one read of the photos that the links show. False when that read
 * fails. Never throws.
 */
export async function picturesAreCurrent(links: readonly PublicLink[], albums: readonly Album[]): Promise<boolean> {
  return outdated(links, albums).then(
    (list) => list.length === 0,
    () => false,
  );
}
