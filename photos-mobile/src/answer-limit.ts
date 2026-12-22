/**
 * A limit on how long the phone waits for the cloud's answer to a sync.
 *
 * React Native's `fetch` has no limit of its own (`createClientBuilder` in
 * `OkHttpClientProvider.kt`), and an answer can get lost while the phone's
 * network holds, such as when a router forgets a connection.
 * One operation at a time runs on a channel, so a request that waited for such
 * an answer without end would hold back every later sync until Photos restarts.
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

/** `answer`, or an error once it took too long. An answer after that reaches nobody. */
export function withinAnswerLimit<T>(answer: Promise<T>, timers: Timers): Promise<T> {
  return withDeadline(answer, {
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
 * `cloud`, with the limit on each question that a sync asks. Files have none: a
 * large one may rightly take longer.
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
