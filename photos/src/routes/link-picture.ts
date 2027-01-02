import { authorizePhotosRoute, withRefreshedSession } from "@/lib/photos-route-server";
import { CloudBusyError, makeLinkPicture } from "@/photos-lib/image-processing/link-picture";
import { createSipsDecoder } from "@/photos-lib/image-processing/platform-decoder";

/**
 * POST /api/link-picture  { photoId }
 *
 * Makes the picture that a chat shows for a public link to the photo, or to an
 * album that shows the photo. Answers `{ picture }`, null when there is nothing
 * to make one from. The page sends the picture on with the link.
 *
 * This route serves Photos on a computer. In the cloud, the manifest gives the
 * address to the `api` function (`infra/src/resize-handler.ts`), which has the
 * memory for a conversion.
 */
export async function POST(req: Request): Promise<Response> {
  const authorized = await authorizePhotosRoute(req);
  if (authorized instanceof Response) return authorized;
  const body = (await req.json().catch(() => null)) as { photoId?: unknown } | null;
  if (typeof body?.photoId !== "string" || body.photoId.length === 0) {
    return Response.json({ error: "photoId is required" }, { status: 400 });
  }
  try {
    const picture = await makeLinkPicture({
      signedFetch: authorized.fetch,
      photoId: body.photoId,
      cloud: process.env.STARKEEP_APP_CLIENT_MODE === "cloud",
      platformDecoder: createSipsDecoder(),
    });
    return withRefreshedSession(Response.json({ picture }), authorized.refreshedCookie);
  } catch (err) {
    console.error(`[link-picture] ${body.photoId}: ${err instanceof Error ? err.message : String(err)}`);
    return Response.json({ error: "The picture couldn't be made." }, { status: err instanceof CloudBusyError ? 503 : 502 });
  }
}
