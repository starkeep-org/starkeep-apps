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
import type { MobileNode } from "../node";
import { MOBILE_DERIVE_CEILING_LONG_EDGE } from "./derive-ladder";
import type { LinkSource } from "./public-links";
import { loadVideoPosters } from "./video-playback";

export interface LinkPreviewDeps {
  readonly node: Pick<MobileNode, "albums" | "databaseAdapter" | "owesChange" | "sync" | "uploads">;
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
  for (const photo of await photosOf(node, source)) {
    if (signal.aborted) return;
    try {
      await makePreviews(photo);
    } catch (err) {
      console.warn(`[links] could not make the previews of ${photo.id}: ${String(err)}`);
    }
    const previews = await smallPreviews(databaseAdapter, photo);
    if (previews.length === 0) continue;
    const sent = await uploads.sendNow(previews);
    // Visitors see a preview once its row is in the cloud as well.
    if (sent > 0 || node.owesChange("starkeep-drive")) {
      await node.sync({ trigger: "link", downloadFiles: false });
    }
    return;
  }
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
