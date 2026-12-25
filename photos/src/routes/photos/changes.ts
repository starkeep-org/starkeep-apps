import { type AuthorizedPhotosFetch, authorizePhotosRoute, withRefreshedSession } from "@/lib/photos-route-server";
import { libraryAddress } from "@/lib/library-address";
import { DERIVED_LABEL_REF } from "@/photos-lib/image-processing/publish-renditions";
import { currentRenditionPolicies } from "@/photos-lib/rendition-policy";

/** The most changes one answer holds, as many as a page of the library. */
const LIMIT = 500;

/**
 * Ask the data server for every change since `since`, a value that it handed
 * out earlier. Null asks for the value that means "now".
 *
 * The value stands for a place in each device's own changes, so the answer
 * holds the changes that a slow device sent late. `updated_after` skips those.
 * `viewId` names another member's library, and null the own one.
 */
export function askForChanges(
  call: AuthorizedPhotosFetch["fetch"],
  since: string | null,
  viewId: string | null,
): Promise<Response> {
  return call(`${libraryAddress(viewId)}/records/changes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ since, limit: LIMIT, include: ["metadata", "labels"], notLabel: DERIVED_LABEL_REF }),
  });
}

/**
 * POST /api/photos/library/changes: the photos that changed since `since` and
 * the ids of the deleted ones, with the value to ask with next.
 *
 * A POST, because the value grows with every device that ever wrote, and an
 * address has a size limit. The page reads two refusals of the data server: 404
 * from one that is too old for the question, and 400 for a value that it cannot
 * continue from.
 */
export async function POST(req: Request, viewId: string | null = null): Promise<Response> {
  const authorized = await authorizePhotosRoute(req);
  if (authorized instanceof Response) return authorized;

  const body = (await req.json().catch(() => null)) as { since?: unknown } | null;
  if (typeof body?.since !== "string") {
    return Response.json({ error: "since must be a value from an earlier answer" }, { status: 400 });
  }
  const upstream = await askForChanges(authorized.fetch, body.since, viewId);
  if (!upstream.ok) {
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { "Content-Type": "application/json" },
    });
  }
  const { records, deleted, hasMore, next } = (await upstream.json()) as {
    records: unknown[];
    deleted: string[];
    hasMore: boolean;
    next: string;
  };
  return withRefreshedSession(
    Response.json({ records, deleted, hasMore, next, policies: currentRenditionPolicies() }),
    authorized.refreshedCookie,
  );
}
