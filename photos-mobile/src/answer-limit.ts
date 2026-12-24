/**
 * A limit on how long the phone waits for the cloud's answer to a sync.
 *
 * An answer can get lost while the phone's network holds, such as when a router
 * forgets a connection. `NetworkLimits.kt` ends a request that goes silent for a
 * minute. The limit here also ends an answer that trickles in, and the wait for
 * a sign-in token. One operation at a time runs on a channel, so either one
 * would otherwise hold back every later sync until Photos restarts.
 */

import type { SyncTransport } from "@starkeep/sync-engine";
import { withDeadline, type Timers } from "./deadline";
import { CloudUnansweredError } from "./work/version-gate";

/**
 * The cloud answers or refuses within half a minute. The rest is for a slow
 * connection to carry one round's rows, because a limit that such a round
 * cannot meet would end every sync at the same place.
 */
export const CLOUD_ANSWER_LIMIT_MS = 5 * 60_000;

/**
 * Whether the client behind `fetch` gave up on a silent cloud. It says so only
 * in its text: "timeout" for an answer that never starts, and "failed to connect
 * to … after 20000ms" for a connection. An answer that stops halfway reaches
 * JavaScript as a complete one (`onResponse` in Expo's `NativeResponse.kt`), so
 * its JSON does not parse. Expo's `FetchError` (`FetchErrors.ts`) starts the text
 * with "fetch failed:". A cloud that answered can name a timeout too, such as in
 * a 504, and its error stays as it is.
 */
const wentSilent = (err: unknown): boolean =>
  err instanceof SyntaxError ||
  (err instanceof Error && err.message.startsWith("fetch failed:") && /time(d )?out|after \d+ms/i.test(err.message));

/**
 * `answer`, or an error once it took too long. An answer after that reaches
 * nobody. The error is the same whether this limit or the client's own on
 * silence came first, because Settings shows it to the member.
 */
export function withinAnswerLimit<T>(answer: Promise<T>, timers: Timers): Promise<T> {
  const orUnanswered = answer.catch((err: unknown) => {
    throw wentSilent(err) ? new CloudUnansweredError() : err;
  });
  return withDeadline(orUnanswered, {
    ms: CLOUD_ANSWER_LIMIT_MS,
    timers,
    onExpiry: () => new CloudUnansweredError(),
  });
}

interface AnsweringCloud {
  readonly transport: SyncTransport;
  readonly readDeploymentSettings: () => Promise<unknown>;
  readonly readSyncUser: () => Promise<{ readonly userId: string | null }>;
  readonly photos?: { readonly transport: SyncTransport };
}

/**
 * `cloud`, with the limit on each question that a sync asks. Files have only the
 * limit on silence: a large one may rightly take longer.
 */
export function limitAnswers<T extends AnsweringCloud>(cloud: T, timers: Timers): T {
  const limited = (transport: SyncTransport): SyncTransport => ({
    exchange: (request) => withinAnswerLimit(transport.exchange(request), timers),
  });
  return {
    ...cloud,
    transport: limited(cloud.transport),
    readDeploymentSettings: () => withinAnswerLimit(cloud.readDeploymentSettings(), timers),
    readSyncUser: () => withinAnswerLimit(cloud.readSyncUser(), timers),
    ...(cloud.photos ? { photos: { ...cloud.photos, transport: limited(cloud.photos.transport) } } : {}),
  };
}
