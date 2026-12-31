/**
 * Albums: a grouping the person curates, kept as a label on each member.
 *
 * Membership is the cross-app label `photos/album=<albumId>` on each original.
 * A label rather than a row in Photos' own tables because the platform can
 * read labels: a public share follows an album by its label, labels already
 * sync to every node Photos runs on, and two devices adding one photo to two
 * albums keep both additions, since each `(record, key, value)` row is its own
 * last-writer-wins domain.
 *
 * The value is a random id, never the album's name. The value is part of the
 * row's identity, so a name there would merge two albums that share a name,
 * split an album renamed while a device was offline, break a public share on
 * rename, and cost two label rows per member for every rename. The names, the
 * cover and the creation time live in Photos' syncable `albums` table.
 *
 * Shared by web Photos and Photos on the phone, so both apply one set of rules.
 * See this package's README.
 */

/** Photos' app id: the namespace its labels live in. */
export const PHOTOS_APP_ID = "photos";

/** The label key naming an original's albums. Photos' manifest declares it. */
export const ALBUM_LABEL_KEY = "album";

/** Photos' private table of albums. */
export const ALBUMS_TABLE = "albums";

/**
 * The most albums one photo may join. The platform caps one key's values on
 * one record at 32, and a write past it is refused whole.
 */
export const ALBUMS_PER_PHOTO_MAX = 32;

/** 128 random bits, as 32 lowercase hex characters. */
const ALBUM_ID = /^[0-9a-f]{32}$/;

/** The longest album title Photos stores. */
export const ALBUM_TITLE_MAX = 200;

/** An album as Photos' own table holds it. */
export interface Album {
  readonly id: string;
  readonly title: string;
  readonly coverRecordId: string | null;
  readonly createdAtMs: number;
}

export function isAlbumId(value: unknown): value is string {
  return typeof value === "string" && ALBUM_ID.test(value);
}

/**
 * The Web Crypto global, present in browsers, in Node and on the phone (where
 * `react-native-get-random-values` installs it). Declared here because this
 * package compiles without the DOM library.
 */
declare const crypto: { getRandomValues<T extends Uint8Array>(bytes: T): T };

export function newAlbumId(random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  return Array.from(random(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A record with its labels, as the data servers render it with `?include=labels`. */
export interface AlbumLabelledRecord {
  readonly parent_id?: string | null;
  readonly labels?: ReadonlyArray<{ readonly app_id: string; readonly key: string; readonly value?: string }>;
}

/**
 * The albums a record belongs to, read off Photos' own labels.
 *
 * A record with a parent belongs to none, whatever it carries: Photos labels
 * originals only, and the platform ignores the label on a child too.
 */
export function albumIdsOf(record: AlbumLabelledRecord): string[] {
  if (record.parent_id) return [];
  const ids = new Set<string>();
  for (const label of record.labels ?? []) {
    if (label.app_id !== PHOTOS_APP_ID || label.key !== ALBUM_LABEL_KEY) continue;
    if (isAlbumId(label.value)) ids.add(label.value);
  }
  return [...ids];
}

/** A title as stored: trimmed, non-empty, bounded. Null when unusable. */
export function normalizeAlbumTitle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const title = raw.trim();
  return title.length > 0 && title.length <= ALBUM_TITLE_MAX ? title : null;
}

/** One row of the `albums` table, as `/app-data/db/albums` returns it. */
export interface AlbumRow {
  album_id?: unknown;
  title?: unknown;
  cover_record_id?: unknown;
  created_at_ms?: unknown;
  deleted?: unknown;
}

/** Whether a row marks its album deleted, in any of the encodings a store returns. */
export function isDeletedAlbumRow(row: AlbumRow): boolean {
  return row.deleted === true || row.deleted === 1 || row.deleted === "true";
}

/** The live albums among the rows, newest first. A malformed row is skipped. */
export function albumsFromRows(rows: readonly AlbumRow[]): Album[] {
  const out: Album[] = [];
  for (const row of rows) {
    if (isDeletedAlbumRow(row)) continue;
    if (!isAlbumId(row.album_id)) continue;
    const title = normalizeAlbumTitle(row.title);
    if (title === null) continue;
    out.push({
      id: row.album_id,
      title,
      coverRecordId: typeof row.cover_record_id === "string" ? row.cover_record_id : null,
      createdAtMs: Number(row.created_at_ms) || 0,
    });
  }
  return out.sort((a, b) => b.createdAtMs - a.createdAtMs || a.id.localeCompare(b.id));
}

/** Membership changes per label request. DSQL caps a write at 3,000 rows. */
export const MEMBERS_PER_REQUEST = 1_000;

export function chunk<T>(items: readonly T[], size: number = MEMBERS_PER_REQUEST): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** The cover an album shows: its chosen cover while still a member, else its newest member. */
export function coverOf<T extends { id: string }>(album: Album, members: readonly T[]): T | null {
  if (album.coverRecordId) {
    const chosen = members.find((m) => m.id === album.coverRecordId);
    if (chosen) return chosen;
  }
  return members[0] ?? null;
}

/**
 * The photo that chats show for an album's public link: the chosen cover, else
 * the photo that the link shows already, else the newest one, each only while it
 * is a member. The photo shown already stays when newer photos arrive, so a
 * growing album does not send a new picture for each of them.
 */
export function linkPhotoOf<T extends { id: string }>(
  coverId: string | null,
  shownId: string | null,
  members: readonly T[],
): T | null {
  return members.find((m) => m.id === coverId) ?? members.find((m) => m.id === shownId) ?? members[0] ?? null;
}

/** How an album list is ordered. */
export type AlbumSort = "last-modified" | "title";

/**
 * Albums in the order the picker shows them. "Last modified" puts the most
 * recently changed first; "Title" sorts by title, ignoring case and accents.
 */
export function sortAlbums<T extends { readonly id: string; readonly title: string; readonly lastModifiedMs: number }>(
  albums: readonly T[],
  sort: AlbumSort,
): T[] {
  const byTitle = (a: T, b: T) =>
    a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id);
  return [...albums].sort(
    sort === "title" ? byTitle : (a, b) => b.lastModifiedMs - a.lastModifiedMs || byTitle(a, b),
  );
}

/** The albums whose title contains `query`, ignoring case and accents. An empty query keeps all. */
export function searchAlbums<T extends { readonly title: string }>(albums: readonly T[], query: string): T[] {
  const needle = fold(query.trim());
  if (needle.length === 0) return [...albums];
  return albums.filter((album) => fold(album.title).includes(needle));
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * The link Photos shows for an album or photo that got several: the one that
 * stays open longest, so its expiry says when sharing ends. The oldest wins a
 * tie, so every device shows the same address. Null when there is none.
 *
 * The platform allows any number of links per album, and two devices can each
 * make one before either sees the other's. Photos treats them as one: stopping
 * stops them all.
 */
export function longestLasting<T extends { readonly createdAtMs: number; readonly expiresAtMs: number | null }>(
  links: readonly T[],
): T | null {
  const end = (link: T) => link.expiresAtMs ?? Infinity;
  return links.reduce<T | null>((best, link) => {
    if (best === null || end(link) > end(best)) return link;
    return end(link) === end(best) && link.createdAtMs < best.createdAtMs ? link : best;
  }, null);
}

/**
 * The cloud's main address, which the cloud names as `mainBaseUrl` with its
 * public links: the custom domain once the cloud answers there. Null for an
 * older cloud, which names none, and for anything but an https address. The
 * caller then keeps the address it knows. Nothing more is checked, because the
 * answer comes from the member's own cloud.
 */
export function mainAddress(named: unknown): string | null {
  return typeof named === "string" && /^https:\/\//.test(named) ? named.replace(/\/+$/, "") : null;
}

/**
 * What a try to delete an album came to. "link-may-stay": Photos kept the
 * album, because a public link of it may outlive it, and the member decides by
 * {@link DELETE_ANYWAY}. "running": another try for the album is under way and
 * answers for both.
 */
export type AlbumDeletion = "deleted" | "link-may-stay" | "running";

/** The question that "Delete album" asks when a public link may outlive the album. */
export const DELETE_ANYWAY = {
  title: "Delete anyway?",
  message: (albumTitle: string) => `A public link to "${albumTitle}" may stay live.`,
  keep: "Keep album",
  delete: "Delete album",
} as const;
