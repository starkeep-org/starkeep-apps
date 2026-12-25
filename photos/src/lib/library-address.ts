/**
 * The data server's address of the library that a route of Photos reads: the
 * member's own, or another member's through a view.
 *
 * A view has an address of its own at the data server and at Photos, never a
 * parameter. A server that is too old for views then answers 404. It would
 * ignore a parameter, and show the member's own photos as somebody else's.
 */

/** The cloud's code for a view that does not open, whatever the reason. */
export const NO_LIBRARY_VIEW = "NO_LIBRARY_VIEW";

const VIEW_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function isViewId(value: string): boolean {
  return VIEW_ID.test(value);
}

/** The address below which the records of a library lie. Null names the own one. */
export function libraryAddress(viewId: string | null): string {
  if (viewId === null) return "/data";
  if (!isViewId(viewId)) throw new Error("not the id of a view");
  return `/data/library-views/${viewId}`;
}
