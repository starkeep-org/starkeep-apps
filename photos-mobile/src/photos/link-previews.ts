/**
 * Sending the small previews of a photo before its public link exists.
 *
 * A chat app fetches a link's picture as soon as somebody pastes the link, and
 * many never look again. The regular uploads keep to Wi-Fi and to an open app,
 * so a photo taken a minute ago would never show in the chat. The member who
 * presses "Create link" asks for this one photo to reach other people, so its
 * small previews go at once, on mobile data too. Its original never goes this
 * way, and neither do the larger previews.
 */

import { typeCategory, type DataRecord, type StarkeepId } from "@starkeep/protocol-primitives";
import { loadStandInsForPage, type DatabaseAdapter } from "@starkeep/storage-adapter";
import { REAL_TIMERS } from "../deadline";
import type { MobileNode } from "../node";
import { MOBILE_DERIVE_CEILING_LONG_EDGE } from "./derive-ladder";
import { BUSY_RETRY_MS, type LinkSource } from "./public-links";
import { loadVideoPosters } from "./video-playback";

export interface LinkPreviewDeps {
  readonly node: Pick<MobileNode, "albums" | "databaseAdapter" | "owesChange" | "syncDrive" | "uploads">;
  /** Make the small previews that a photo lacks. */
  readonly makePreviews: (record: DataRecord) => Promise<unknown>;
}

/**
 * Bring the picture that a link's preview shows to the cloud: the photo's own,
 * or that of the album's newest photo with a preview, which is the one that
 * cloud Photos picks. `signal` ends the search through an album.
 */
export async function sendLinkPreviews(
  { node, makePreviews }: LinkPreviewDeps,
  source: LinkSource,
  signal: { readonly aborted: boolean },
): Promise<void> {
  const { databaseAdapter, uploads } = node;
  if (!uploads) return;
  const sendFiles = (ids: readonly StarkeepId[]) => againWhileBusy(() => uploads.sendNow(ids));
  const sendRows = () => againWhileBusy(() => node.syncDrive({ trigger: "link", downloadFiles: false }));
  for (const photo of await photosOf(node, source)) {
    if (signal.aborted) return;
    try {
      await makePreviews(photo);
    } catch (err) {
      console.warn(`[links] could not make the previews of ${photo.id}: ${String(err)}`);
    }
    const previews = await smallPreviews(databaseAdapter, photo);
    if (previews.length === 0) continue;
    // Visitors see a preview once both its row and its file are in the cloud. The
    // rows go beside the files, so on a slow connection the link shows the
    // previews that arrived, although a larger one still sends.
    const rows = node.owesChange("starkeep-drive")
      ? sendRows().then(
          () => true,
          (err: unknown) => {
            console.warn(`[links] could not send the rows of the previews yet: ${String(err)}`);
            return false;
          },
        )
      : false;
    const [sent, rowsSent] = await Promise.all([sendFiles(previews), rows]);
    // Once more after a failure. An earlier run of Photos can have left rows unsent, too.
    if (sent > 0 && !rowsSent) await sendRows();
    return;
  }
}

/**
 * `send`, again after a pause while the cloud is too busy to answer. A chat asks
 * for the picture once, so the next regular sync would come too late. Both
 * requests are safe to repeat.
 */
async function againWhileBusy<T>(send: () => Promise<T>): Promise<T> {
  for (const pause of BUSY_RETRY_MS) {
    try {
      return await send();
    } catch (err) {
      if (!/failed: (429|503)\b/.test(String(err))) throw err;
      await new Promise<void>((resolve) => REAL_TIMERS.setTimeout(resolve, pause));
    }
  }
  return send();
}

async function photosOf(
  { albums, databaseAdapter }: LinkPreviewDeps["node"],
  source: LinkSource,
): Promise<readonly DataRecord[]> {
  if (source.kind === "album") return albums.members(source.albumId);
  const photo = await databaseAdapter.get(source.photoId as StarkeepId);
  return photo && !photo.deletedAt ? [photo] : [];
}

/** A photo's previews of up to 1280 pixels, or a video's poster frames, smallest first. */
async function smallPreviews(database: DatabaseAdapter, photo: DataRecord): Promise<StarkeepId[]> {
  if (typeCategory(photo.type) === "video") {
    const posters = (await loadVideoPosters(database, [photo])).get(photo.id);
    return [posters?.thumb, posters?.large].flatMap((poster) => (poster ? [poster.id as StarkeepId] : []));
  }
  return ((await loadStandInsForPage(database, [photo])).get(photo.id) ?? [])
    .filter((s) => s.fidelity !== null && s.fidelity <= MOBILE_DERIVE_CEILING_LONG_EDGE)
    .sort((a, b) => a.fidelity! - b.fidelity!)
    .map((s) => s.id);
}
