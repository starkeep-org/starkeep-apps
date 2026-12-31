/**
 * Public links from the phone: thin calls to the platform's public-share
 * routes on Photos' own channel, as web Photos makes them
 * (`photos/src/routes/public-links.ts`).
 *
 * An album's link is a label share of Photos' `album` label; a photo's link
 * is a record share of the photo's record. The platform owns every rule that
 * matters, such as who may publish, what a visitor sees and the lifetimes,
 * and checks them on each call. A Photos link serves stand-ins, and a video's
 * original only while the cloud holds no playable copy of it.
 *
 * Links live in the cloud alone, so every call needs the cloud. Albums do not.
 *
 * ## A photo not yet in the cloud
 *
 * The platform refuses a record link until the record exists in the cloud.
 * A photo taken a minute ago may not have synced yet, so {@link
 * LinkClient.createForPhoto} syncs once and asks once more before it gives up
 * (decision 4 of the STA-92 plan). An album link needs no retry: the label
 * share exists without its members, and visitors see the photos as they
 * arrive.
 *
 * ## One link per album or photo
 *
 * The platform allows any number of links to one album, and Photos shows one
 * (question F111). {@link changeLink} therefore reads the links before each
 * change and applies it to every link of the album or photo, so "Stop sharing"
 * leaves none open, and a change tried again never makes a second link.
 */

import { ALBUM_LABEL_KEY, isAlbumId, longestLasting } from "@starkeep/photos-albums";
import { EXPIRED, raceDeadline, REAL_TIMERS, type Timers } from "../deadline";

/** The lifetimes the platform accepts, as the link screen offers them. */
export const LINK_LIFETIMES = [
  { id: "1d", label: "1 day" },
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
  { id: "1y", label: "1 year" },
  { id: "never", label: "Never expires" },
] as const;

export type LinkLifetime = (typeof LINK_LIFETIMES)[number]["id"];

export const DEFAULT_LINK_LIFETIME: LinkLifetime = "30d";

/** A link as the phone sees it: an album's or a photo's, never a raw source. */
export interface PhotosLink {
  readonly id: string;
  readonly albumId: string | null;
  readonly photoId: string | null;
  readonly linkToken: string;
  readonly title: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number | null;
}

/** Why a link call did not answer. */
export type LinkProblem =
  /** The phone is signed out, so there is no cloud to ask. */
  | { readonly kind: "signed-out" }
  /** The cloud could not be reached. */
  | { readonly kind: "offline" }
  /** The cloud turned the request away, did not answer in time, or broke off its answer. */
  | { readonly kind: "busy" }
  /** Photos was installed without approval to publish public links. */
  | { readonly kind: "not-approved" }
  /** The photo has not reached the cloud yet, even after a sync. */
  | { readonly kind: "not-in-cloud" }
  /** Anything else the cloud refused, in its own words. */
  | { readonly kind: "refused"; readonly message: string };

export type LinkResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problem: LinkProblem };

/** The links the member has, and whether Photos may make more. */
export interface LinkList {
  readonly mayPublish: boolean;
  readonly links: readonly PhotosLink[];
}

export interface LinkClient {
  list(): Promise<LinkResult<LinkList>>;
  createForAlbum(albumId: string, title: string, lifetime: LinkLifetime): Promise<LinkResult<PhotosLink>>;
  createForPhoto(photoId: string, title: string, lifetime: LinkLifetime): Promise<LinkResult<PhotosLink>>;
  /** Change a link's lifetime (counted from now), its title, or its address. */
  update(
    id: string,
    change: { readonly lifetime?: LinkLifetime; readonly title?: string; readonly rotateLink?: true },
  ): Promise<LinkResult<PhotosLink>>;
  /** Stop sharing. The address stops working. */
  stop(id: string): Promise<LinkResult<null>>;
  /** Where a visitor opens the link. */
  addressOf(link: Pick<PhotosLink, "linkToken">): string;
}

interface PlatformShare {
  id: string;
  linkToken: string;
  source: { kind: "label"; key: string; value: string } | { kind: "record"; recordId: string };
  title: string;
  createdAtMs: number;
  expiresAtMs: number | null;
}

/** The platform's answer for a record it cannot find in the cloud. */
const NO_SUCH_RECORD = "No such record to share";

/** The platform's answer for a link that is already gone. */
const NO_SUCH_LINK = "Not found";

/**
 * How long one request may take. `fetch` alone would leave the link screen busy
 * for a minute on a stalled connection (`NetworkLimits.kt`).
 *
 * A change waits longer than a read: the cloud works on a request for up to 30
 * seconds, and a change that lands after Photos gave it up stays unseen until
 * the next read of the links.
 */
export const LINK_READ_MS = 20_000;
export const LINK_CHANGE_MS = 35_000;

/**
 * The pauses before a request that a busy cloud turned away goes out again.
 * Never for a new link: the phone cannot tell a refused request from one that
 * took effect and lost its answer, and a second one would make a second link.
 */
export const BUSY_RETRY_MS = [500, 1_500];

/**
 * How long a new link waits for the picture of its preview. The previews of a
 * photo are a few hundred kilobytes at most, and the member watches "Creating…"
 * meanwhile. The link follows in any case, and what still sends goes on.
 */
export const LINK_PREVIEW_MS = 10_000;

export function createLinkClient(options: {
  /**
   * Photos' channel on the cloud the phone signed in to, with the fetch that
   * signs every request, or null while the phone is signed out.
   */
  readonly channel: (() => { readonly baseUrl: string; readonly fetch: typeof fetch } | null);
  /** Send this phone's changes to the cloud once, for a photo not there yet. */
  readonly syncOnce: () => Promise<unknown>;
  /**
   * Bring the picture of the link's preview to the cloud. The signal aborts
   * once the link stops waiting for it.
   */
  readonly sendPreviews: (source: LinkSource, signal: AbortSignal) => Promise<unknown>;
  readonly timers?: Timers;
}): LinkClient {
  const timers = options.timers ?? REAL_TIMERS;

  async function call<T>(
    path: string,
    init: { method: string; body?: unknown },
    read: (body: unknown) => T,
  ): Promise<LinkResult<T>> {
    const pauses = init.method === "POST" ? [] : BUSY_RETRY_MS;
    for (const pause of [...pauses, null]) {
      const result = await callOnce(path, init, read);
      // A request that ran out of time has cost the member enough of a wait.
      if (result === EXPIRED) break;
      if (pause === null || result.ok || result.problem.kind !== "busy") return result;
      await new Promise<void>((resolve) => timers.setTimeout(resolve, pause));
    }
    return { ok: false, problem: { kind: "busy" } };
  }

  async function callOnce<T>(
    path: string,
    init: { method: string; body?: unknown },
    read: (body: unknown) => T,
  ): Promise<LinkResult<T> | typeof EXPIRED> {
    const channel = options.channel();
    if (!channel) return { ok: false, problem: { kind: "signed-out" } };
    let res: Response;
    let body: { error?: unknown } | null;
    const abort = new AbortController();
    try {
      const answer = await raceDeadline(
        (async () => {
          const answered = await channel.fetch(`${channel.baseUrl}/apps/photos${path}`, {
            method: init.method,
            signal: abort.signal,
            ...(init.body !== undefined
              ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }
              : {}),
          });
          return { res: answered, body: (await answered.json().catch(() => null)) as { error?: unknown } | null };
        })(),
        { ms: init.method === "GET" ? LINK_READ_MS : LINK_CHANGE_MS, timers },
      );
      if (answer === EXPIRED) {
        // Withdrawn, so a stalled request does not go out after Photos gave it up.
        abort.abort();
        return EXPIRED;
      }
      ({ res, body } = answer);
    } catch (err) {
      if (err instanceof Error && err.name === "SignedOutError") {
        return { ok: false, problem: { kind: "signed-out" } };
      }
      return { ok: false, problem: { kind: "offline" } };
    }
    if (!res.ok) {
      const message = typeof body?.error === "string" ? body.error : `The cloud answered ${res.status}`;
      if (res.status === 401) return { ok: false, problem: { kind: "signed-out" } };
      if (res.status === 403 && /not approved to publish/.test(message)) {
        return { ok: false, problem: { kind: "not-approved" } };
      }
      if (res.status === 404 && message === NO_SUCH_RECORD) {
        return { ok: false, problem: { kind: "not-in-cloud" } };
      }
      if (res.status >= 500 || res.status === 429) return { ok: false, problem: { kind: "busy" } };
      return { ok: false, problem: { kind: "refused", message } };
    }
    // The cloud answered, and the answer broke off. Not "offline": a deletion
    // would then take the album although the cloud may hold a link to it.
    if (body === null) return { ok: false, problem: { kind: "busy" } };
    return { ok: true, value: read(body) };
  }

  /** Give the preview's picture its head start. Never rejects. */
  async function previewsFirst(source: LinkSource): Promise<void> {
    if (!options.channel()) return;
    const abort = new AbortController();
    const sending = options.sendPreviews(source, abort.signal).catch((err: unknown) => {
      console.warn(`[links] could not send the preview of a link first: ${String(err)}`);
    });
    if ((await raceDeadline(sending, { ms: LINK_PREVIEW_MS, timers })) === EXPIRED) abort.abort();
  }

  const one = (body: unknown) => linkView((body as { publicShare: PlatformShare }).publicShare);

  async function create(source: PlatformShare["source"], title: string, lifetime: LinkLifetime) {
    return call("/data/public-shares", { method: "POST", body: { source, title, lifetime } }, one);
  }

  return {
    list: () =>
      call("/data/public-shares", { method: "GET" }, (body) => {
        const { publicShares, mayPublish } = body as { publicShares: PlatformShare[]; mayPublish: boolean };
        return { mayPublish: mayPublish === true, links: publicShares.filter(isPhotosLink).map(linkView) };
      }),

    async createForAlbum(albumId, title, lifetime) {
      if (!isAlbumId(albumId)) return { ok: false, problem: { kind: "refused", message: "Not an album" } };
      await previewsFirst({ kind: "album", albumId });
      return create({ kind: "label", key: ALBUM_LABEL_KEY, value: albumId }, title, lifetime);
    },

    async createForPhoto(photoId, title, lifetime) {
      await previewsFirst({ kind: "photo", photoId });
      const source = { kind: "record", recordId: photoId } as const;
      const first = await create(source, title, lifetime);
      if (first.ok || first.problem.kind !== "not-in-cloud") return first;
      // The photo may not have reached the cloud yet: send it, and ask once more.
      try {
        await options.syncOnce();
      } catch {
        return first;
      }
      return create(source, title, lifetime);
    },

    update: (id, change) => call(`/data/public-shares/${id}`, { method: "PATCH", body: change }, one),

    async stop(id) {
      const result = await call(`/data/public-shares/${id}`, { method: "DELETE" }, () => null);
      // Stopped already: from another device, or by a request that lost its answer.
      if (!result.ok && result.problem.kind === "refused" && result.problem.message === NO_SUCH_LINK) {
        return { ok: true, value: null };
      }
      return result;
    },

    addressOf(link) {
      const base = options.channel()?.baseUrl ?? "";
      return `${base}/apps/photos/p/${link.linkToken}`;
    },
  };
}

/** Whether a share is one of Photos' own kinds: an album's or a photo's. */
function isPhotosLink(share: PlatformShare): boolean {
  return share.source.kind === "record" || share.source.key === ALBUM_LABEL_KEY;
}

function linkView(share: PlatformShare): PhotosLink {
  return {
    id: share.id,
    albumId: share.source.kind === "label" ? share.source.value : null,
    photoId: share.source.kind === "record" ? share.source.recordId : null,
    linkToken: share.linkToken,
    title: share.title,
    createdAtMs: share.createdAtMs,
    expiresAtMs: share.expiresAtMs,
  };
}

/** What a link opens: an album or one photo. */
export type LinkSource =
  | { readonly kind: "album"; readonly albumId: string }
  | { readonly kind: "photo"; readonly photoId: string };

/** Every link to an album or photo, live or expired. */
export function linksTo(links: readonly PhotosLink[], source: LinkSource): PhotosLink[] {
  return links.filter((l) => (source.kind === "album" ? l.albumId === source.albumId : l.photoId === source.photoId));
}

/** The link Photos shows for an album or photo, or null. */
export function linkTo(links: readonly PhotosLink[], source: LinkSource): PhotosLink | null {
  return longestLasting(linksTo(links, source));
}

/** A change the member makes to the link of an album or photo. */
export type LinkChange =
  | { readonly kind: "create"; readonly title: string; readonly lifetime: LinkLifetime }
  | { readonly kind: "lifetime"; readonly lifetime: LinkLifetime }
  /** Give the link a new address in place of the one that ends in `linkToken`. */
  | { readonly kind: "replace"; readonly linkToken: string }
  | { readonly kind: "stop" };

/**
 * Whether `links`, all of one album or photo, already show what the change
 * asks for. A change whose answer got lost can have landed. A new lifetime
 * counts from the change, so the links cannot tell whether one landed.
 */
export function changeLanded(links: readonly PhotosLink[], change: LinkChange): boolean {
  switch (change.kind) {
    case "create":
      return links.length > 0;
    case "lifetime":
      return false;
    case "replace":
      return links.length === 1 && links[0]!.linkToken !== change.linkToken;
    case "stop":
      return links.length === 0;
  }
}

/** Make a change to the link of an album or photo, as the cloud's links stand now. */
export async function changeLink(
  client: LinkClient,
  source: LinkSource,
  change: LinkChange,
): Promise<LinkResult<null>> {
  const read = await client.list();
  if (!read.ok) return read;
  const links = linksTo(read.value.links, source);
  if (changeLanded(links, change)) return DONE;
  if (change.kind === "create") {
    const created =
      source.kind === "album"
        ? await client.createForAlbum(source.albumId, change.title, change.lifetime)
        : await client.createForPhoto(source.photoId, change.title, change.lifetime);
    return created.ok ? DONE : created;
  }
  const shown = longestLasting(links);
  // A failure leaves the other links for the next try, which reads them again.
  for (const link of links) {
    const result =
      change.kind === "lifetime"
        ? await client.update(link.id, { lifetime: change.lifetime })
        : change.kind === "stop" || link !== shown
          ? await client.stop(link.id)
          : link.linkToken === change.linkToken
            ? await client.update(link.id, { rotateLink: true })
            : DONE;
    if (!result.ok) return result;
  }
  return DONE;
}

const DONE = { ok: true, value: null } as const;

/** Whether a link still opens at `nowMs`. */
export function isLive(link: Pick<PhotosLink, "expiresAtMs">, nowMs: number): boolean {
  return link.expiresAtMs === null || link.expiresAtMs > nowMs;
}

/** The albums whose link still opens. */
export function sharedAlbumIdsOf(links: readonly PhotosLink[], nowMs: number): Set<string> {
  return new Set(links.filter((l) => l.albumId !== null && isLive(l, nowMs)).map((l) => l.albumId as string));
}

/** What the link screen says about a problem. */
export function problemText(problem: LinkProblem): string {
  switch (problem.kind) {
    case "signed-out":
      return "Links need the cloud. Sign in to make one.";
    case "offline":
      return "Links need a connection.";
    case "busy":
      return "The cloud isn't answering.";
    case "not-approved":
      return "Photos wasn't approved to publish links. Ask whoever runs Starkeep.";
    case "not-in-cloud":
      return "This photo hasn't reached the cloud yet.";
    case "refused":
      return problem.message;
  }
}

/** Whether "Try again" could help. */
export function canRetry(problem: LinkProblem): boolean {
  return problem.kind === "offline" || problem.kind === "busy" || problem.kind === "not-in-cloud";
}

/** "Expires 29 Dec 2026", "Never expires", "Expired". */
export function expiryText(
  link: Pick<PhotosLink, "expiresAtMs">,
  nowMs: number,
  formatDate: (ms: number) => string,
): string {
  if (link.expiresAtMs === null) return "Never expires";
  if (link.expiresAtMs <= nowMs) return "Expired";
  return `Expires ${formatDate(link.expiresAtMs)}`;
}
