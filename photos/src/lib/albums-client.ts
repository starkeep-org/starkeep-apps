/**
 * The browser's calls to Photos' album and public-link routes.
 *
 * Same-origin, through `withBasePath`, with the one refresh-and-retry every
 * Photos route gets (`fetchWithSession`). Each call throws with the server's
 * own message, so a dialog can show it as it is.
 */

import type { Album } from "@/photos-lib/client";
import type { LinkPicture } from "@/photos-lib/image-processing/link-picture";
import { withBasePath } from "./base-path";
import { CLOUD_BUSY } from "./cloud-busy";
import { fetchWithSession } from "./data-client";
import { RequestFailedError } from "./data-server-client";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetchWithSession(withBasePath(path), {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) {
    const busy = res.status === 429 || res.status >= 500;
    throw new RequestFailedError(res.status, body?.error ?? (busy ? CLOUD_BUSY : `${path} failed: ${res.status}`));
  }
  return body as T;
}

export interface AlbumList {
  readonly albums: readonly Album[];
  /** Albums whose row says deleted. An album with no row yet is in neither list. */
  readonly deletedIds: readonly string[];
}

export async function listAlbums(): Promise<AlbumList> {
  return call<AlbumList>("/api/albums");
}

export async function createAlbum(title: string): Promise<Album> {
  return (
    await call<{ album: Album }>("/api/albums", { method: "POST", body: JSON.stringify({ title }) })
  ).album;
}

export async function updateAlbum(
  id: string,
  change: { title?: string; coverRecordId?: string | null },
): Promise<void> {
  await call(`/api/albums/${id}`, { method: "PATCH", body: JSON.stringify(change) });
}

export async function deleteAlbum(id: string): Promise<void> {
  await call(`/api/albums/${id}`, { method: "DELETE" });
}

export async function changeAlbumMembers(
  id: string,
  change: { add?: readonly string[]; remove?: readonly string[] },
): Promise<void> {
  await call(`/api/albums/${id}/members`, { method: "POST", body: JSON.stringify(change) });
}

/** A public link to an album or to one photo, as the owner sees it. */
export interface PublicLink {
  readonly id: string;
  /** Set for an album's link, null for a photo's. */
  readonly albumId: string | null;
  /** Set for a photo's link, null for an album's. */
  readonly photoId: string | null;
  readonly linkToken: string;
  readonly title: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number | null;
  /** The picture that chats show for the link, or null without one. Absent on an older cloud, which keeps none. */
  readonly preview?: { readonly recordId: string; readonly version: string } | null;
}

/** The lifetimes a person may choose, in the platform's spelling. */
export const LINK_LIFETIMES = [
  { value: "1d", label: "1 day" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "1y", label: "1 year" },
  { value: "never", label: "Never expires" },
] as const;

export type LinkLifetime = (typeof LINK_LIFETIMES)[number]["value"];

export const DEFAULT_LINK_LIFETIME: LinkLifetime = "30d";

/**
 * This person's links, or why there are none to show: a computer that is
 * signed out or offline cannot reach the cloud, where links live.
 * `viewerBaseUrl` is cloud Photos' main address, or null in cloud Photos on a
 * cloud that names none.
 */
export type PublicLinksState =
  /**
   * `answered` says that the cloud was there and gave no list, so Photos cannot
   * tell whether an album has a link. False on a computer that never reached it.
   */
  | { readonly available: false; readonly reason: string; readonly answered: boolean }
  | {
      readonly available: true;
      readonly mayPublish: boolean;
      readonly viewerBaseUrl: string | null;
      readonly links: readonly PublicLink[];
    };

export async function listPublicLinks(signal: AbortSignal): Promise<PublicLinksState> {
  const state = await call<PublicLinksState | null>("/api/public-links", { signal });
  // The answer broke off, or the page gave it up midway. The cloud may hold a link.
  if (state === null) throw new Error(CLOUD_BUSY);
  return state;
}

/** `previewError` says why the cloud took the link and refused its picture. */
export async function createPublicLink(
  input: ({ albumId: string } | { photoId: string }) & {
    title: string;
    lifetime: LinkLifetime;
    preview?: LinkPicture;
  },
): Promise<{ link: PublicLink; previewError?: string }> {
  return call("/api/public-links", { method: "POST", body: JSON.stringify(input) });
}

export async function updatePublicLink(
  id: string,
  change: {
    title?: string;
    lifetime?: LinkLifetime;
    rotateLink?: true;
    /** A new picture, or null to remove it, with the version that this device saw. The cloud refuses it when another device came first. */
    preview?: LinkPicture | null;
    seenPreviewVersion?: string | null;
  },
): Promise<PublicLink> {
  return (
    await call<{ link: PublicLink }>(`/api/public-links/${id}`, {
      method: "PATCH",
      body: JSON.stringify(change),
    })
  ).link;
}

/** Stop a link. One that another device stopped already counts as stopped. */
export async function deletePublicLink(id: string, signal?: AbortSignal): Promise<void> {
  try {
    await call(`/api/public-links/${id}`, { method: "DELETE", ...(signal ? { signal } : {}) });
  } catch (err) {
    if (!(err instanceof Error && err.message === "Not found")) throw err;
  }
}

/**
 * The URL a visitor opens: `p/<token>` under `viewerBaseUrl`, or under this
 * page's origin and Photos' mount when there is none.
 */
export function publicLinkUrl(
  linkToken: string,
  viewerBaseUrl: string | null,
  origin: string = window.location.origin,
): string {
  if (viewerBaseUrl) return `${viewerBaseUrl.replace(/\/+$/, "")}/p/${linkToken}`;
  return `${origin}${withBasePath(`/p/${linkToken}`)}`;
}
