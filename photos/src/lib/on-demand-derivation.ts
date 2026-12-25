/**
 * Asking the server to derive a rung for a tile that is on screen.
 *
 * ## Why this exists at all
 *
 * It covers the one case no amount of queue design on the owning node fixes:
 * the originals are in the cloud, no local Photos process has ever run against
 * them, and someone opens the grid. There is nothing to wait for, so the viewer
 * asks.
 *
 * Everything else derives from that being a *last resort*:
 *
 * - **Only what is on screen.** Not the library, not a prefetch. A scroll
 *   discovers more; a page load does not commit to the whole catalogue.
 * - **Only rungs that are actually missing.** The list response says which, so
 *   this is never a guess from an absence — the tile has been told the rung is
 *   missing, told it is derivable, and told its pixel size.
 * - **Never a record the server said it cannot decode.** That request would
 *   fail every time it was made.
 * - **Once per record and target per session.** A tile and a fullscreen viewer
 *   need different rungs. Re-entering either surface does not repeat its
 *   request, while opening the viewer after the grid may still request the
 *   larger rung.
 *
 * ## The bound is the account's, not this machine's
 *
 * Derivation runs in a Lambda, and the account's invocation pool is small and
 * shared — one cloud page load already issues roughly a dozen invocations
 * against a default ceiling of ten. Fanning out to the size of the viewport
 * would throttle the very page-serving function rendering the page, and the
 * result presents as tiles that never arrive rather than as a capacity problem.
 *
 * So the ceiling is a declared number, and the share taken of it is a minority:
 * a third, leaving room for the page load happening at the same time. At the
 * default that is three in flight, which fills a twenty-tile viewport in about
 * two seconds at the measured per-record cost.
 *
 * The `/ 3` is a guess and is stated as one. It holds while Lambda is the
 * bottleneck; somewhere above a ceiling of roughly forty the binding constraint
 * stops being invocation slots and becomes the data server and object storage
 * on the read side, which is why this clamps rather than growing without bound.
 */

import { resolveAppApiSource } from "./data-client";
import { fetchRuntimeConfig, type RuntimeConfig } from "./runtime-config";

const MIN_IN_FLIGHT = 1;
const MAX_IN_FLIGHT = 12;
const SHARE_OF_POOL = 3;

export function inFlightBudget(lambdaConcurrency: number): number {
  return Math.min(
    MAX_IN_FLIGHT,
    Math.max(MIN_IN_FLIGHT, Math.floor(lambdaConcurrency / SHARE_OF_POOL)),
  );
}

/**
 * Browser-driven derivation is the cloud fallback. Locally, the supervised
 * library sweep already owns this work; starting the request queue as well
 * makes two independent sharp pipelines derive the same record at once.
 */
export function shouldDeriveOnDemand(config: RuntimeConfig | null): boolean {
  return Boolean(config?.apiGatewayUrl);
}

interface Request {
  recordId: string;
  targetLongEdge: number;
}

const requested = new Set<string>();
const queue: Request[] = [];
let inFlight = 0;
let budget: number | null = null;
/** How many callers hold the queue back. */
let holds = 0;
let completedHandler: ((recordId: string, targetLongEdge: number) => void) | null = null;

export function setDerivationCompletedHandler(
  handler: ((recordId: string, targetLongEdge: number) => void) | null,
): void {
  completedHandler = handler;
}

/**
 * Ask for `targetLongEdge` pixels of `recordId`, if nobody has this session.
 *
 * Fire-and-forget on purpose: the caller is a tile, and the answer it cares
 * about does not come back through this call — it arrives as a rendition the
 * next list refresh picks up. Making this awaitable would invite a tile to
 * render a spinner against a request whose completion is not the event it is
 * waiting for.
 */
export function requestDerivation(recordId: string, targetLongEdge: number): void {
  const key = `${recordId}:${targetLongEdge}`;
  if (requested.has(key)) return;
  requested.add(key);
  queue.push({ recordId, targetLongEdge });
  void pump();
}

/**
 * Hold every request back until the answer is called. The page does so while
 * its photos and albums load, because both draw on the same few functions.
 */
export function holdDerivation(): () => void {
  holds += 1;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holds -= 1;
    void pump();
  };
}

/** Test seam, and what a sign-out should call. */
export function resetDerivationRequests(): void {
  requested.clear();
  queue.length = 0;
  inFlight = 0;
  budget = null;
}

async function pump(): Promise<void> {
  if (holds > 0) return;
  if (budget === 0) {
    queue.length = 0;
    return;
  }
  if (budget === null) {
    const config = await fetchRuntimeConfig();
    if (!shouldDeriveOnDemand(config)) {
      // The local worker is subscribed to the same data-plane events and will
      // fill these rungs breadth-first. Drop the browser queue so it cannot
      // compete with that worker for CPU or publish redundant siblings.
      queue.length = 0;
      budget = 0;
      return;
    }
    budget = inFlightBudget(config?.lambdaConcurrency ?? 10);
  }
  while (inFlight < budget && queue.length > 0) {
    const next = queue.shift()!;
    inFlight++;
    void run(next).finally(() => {
      inFlight--;
      void pump();
    });
  }
}

async function run(request: Request): Promise<void> {
  const startedAt = performance.now();
  try {
    const source = await resolveAppApiSource();
    const response = await fetch(`${source.baseUrl}/api/resize`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...source.headers },
      body: JSON.stringify({
        targetId: request.recordId,
        // The rung the tile was told it was missing, in pixels. Naming a size
        // class here would put the ladder in the client, which is the one place
        // it must never be.
        targetLongEdge: request.targetLongEdge,
      }),
    });
    const elapsedMs = Math.round(performance.now() - startedAt);
    if (response.status === 409 && (await sourceAwaitingUpload(response))) {
      // Not now rather than not ever: the original is still on the device
      // that took it. The tile asks again only when its resolution changes,
      // which happens once the original lands and the rung reads `pending`.
      console.log(
        `[derive-demand] record=${request.recordId} target=${request.targetLongEdge} ` +
          `status=409 source-awaiting-upload elapsedMs=${elapsedMs}`,
      );
      requested.delete(`${request.recordId}:${request.targetLongEdge}`);
    } else if (!response.ok) {
      console.warn(
        `[derive-demand] record=${request.recordId} target=${request.targetLongEdge} ` +
          `status=${response.status} elapsedMs=${elapsedMs}`,
      );
    } else {
      console.log(
        `[derive-demand] record=${request.recordId} target=${request.targetLongEdge} ` +
          `status=${response.status} elapsedMs=${elapsedMs}`,
      );
      completedHandler?.(request.recordId, request.targetLongEdge);
    }
  } catch (error) {
    console.warn(
      `[derive-demand] record=${request.recordId} target=${request.targetLongEdge} failed`,
      error,
    );
    // A failed request is a tile that keeps its placeholder. It is not retried
    // this session: whatever made it fail — a throttle, a decode the server
    // cannot do — will still be true in a few seconds, and a retry loop against
    // a shared invocation pool is how one slow tile becomes a broken page.
  }
}

async function sourceAwaitingUpload(response: Response): Promise<boolean> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error === "source-awaiting-upload";
}
