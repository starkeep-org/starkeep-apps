/**
 * The words the album screens show. Plain functions, so a Node test reads
 * them without rendering anything.
 */

/** "1 item", "12 items · Shared". */
export function albumSizeText(count: number, shared: boolean): string {
  const size = `${count} ${count === 1 ? "item" : "items"}`;
  return shared ? `${size} · Shared` : size;
}

/** "Added 3 photos to Trip". */
export function addedText(count: number, title: string): string {
  return `Added ${count} ${count === 1 ? "photo" : "photos"} to ${title}`;
}

/**
 * Why some photos stayed out of an album: they already belong to the most
 * albums a photo may join. Names the first one, as web Photos does.
 */
export function atCapText(names: readonly string[], max: number): string {
  const first = names[0] ?? "This photo";
  const rest = names.length - 1;
  const subject = rest > 0 ? `"${first}" and ${rest} more ${rest === 1 ? "photo are" : "photos are"}` : `"${first}" is`;
  return `${subject} already in ${max} albums, the most a photo can join.`;
}

/** What an empty album says. */
export const EMPTY_ALBUM_TEXT = "No photos yet. To add photos, open one and press Share, then Add to album.";

/** The question "Delete album" asks, as web Photos asks it. */
export function deleteAlbumQuestion(title: string, shared: boolean): string {
  const base = `Delete the album "${title}"? The photos stay in your library.`;
  return shared ? `${base} Its public link stops working too.` : base;
}
