import { type AuthorizedPhotosFetch, authorizePhotosRoute, withRefreshedSession } from "@/lib/photos-route-server";
import { isViewId, libraryAddress, NO_LIBRARY_VIEW } from "@/lib/library-address";

/**
 * Views of another member's library.
 *
 *   GET    /api/library-views                    who views the own photos, and whose photos the member may view
 *   POST   /api/library-views                    make a link that lets one person view the own photos
 *   POST   /api/library-views/accept   { code }  turn a link into a view
 *   DELETE /api/library-views/:id                end a view, or a link that nobody accepted
 *   GET    /api/library-views/:id/captions/:photoId
 *
 * The list, the changes, the sizes and the albums of a view are the handlers
 * of the own library with the view's id (`src/server-app.ts`). The cloud
 * decides who may do what. Photos on a computer has no views, and its data
 * server answers 404.
 */

const MANAGE = "/data/library-views";

/** The answer for a view that does not exist, in the form of the cloud's own. */
export function noSuchView(): Response {
  return Response.json({ error: "No such view", code: NO_LIBRARY_VIEW }, { status: 404 });
}

/** Pass a request on, and its answer back. No cache keeps an answer: one of them holds a link's code. */
async function pass(
  req: Request,
  call: (fetch: AuthorizedPhotosFetch["fetch"]) => Promise<Response>,
): Promise<Response> {
  const authorized = await authorizePhotosRoute(req);
  if (authorized instanceof Response) return authorized;
  const upstream = await call(authorized.fetch);
  return withRefreshedSession(
    new Response(await upstream.text(), {
      status: upstream.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    }),
    authorized.refreshedCookie,
  );
}

const JSON_BODY = { "Content-Type": "application/json" };

export function GET(req: Request): Promise<Response> {
  return pass(req, (fetch) => fetch(MANAGE));
}

export function POST(req: Request): Promise<Response> {
  return pass(req, (fetch) => fetch(MANAGE, { method: "POST", headers: JSON_BODY, body: "{}" }));
}

export async function ACCEPT(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { code?: unknown } | null;
  if (typeof body?.code !== "string") return Response.json({ error: "code is required" }, { status: 400 });
  const { code } = body;
  return pass(req, (fetch) =>
    fetch(`${MANAGE}/accept`, { method: "POST", headers: JSON_BODY, body: JSON.stringify({ code }) }),
  );
}

export async function DELETE(req: Request, viewId: string): Promise<Response> {
  if (!isViewId(viewId)) return noSuchView();
  return pass(req, (fetch) => fetch(libraryAddress(viewId), { method: "DELETE" }));
}

/** The caption of one photo of a view. A photo without one, and one that the view does not show, answer null. */
export async function CAPTION(req: Request, viewId: string, photoId: string): Promise<Response> {
  const authorized = await authorizePhotosRoute(req);
  if (authorized instanceof Response) return authorized;
  const query = new URLSearchParams({ record: photoId });
  const upstream = await authorized.fetch(`${libraryAddress(viewId)}/app-rows/image_enriched?${query}`);
  if (!upstream.ok) {
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { "Content-Type": "application/json" },
    });
  }
  const { rows } = (await upstream.json()) as { rows?: Array<{ caption?: string | null }> };
  return withRefreshedSession(Response.json({ caption: rows?.[0]?.caption ?? null }), authorized.refreshedCookie);
}
