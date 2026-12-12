/**
 * Whether this phone may sync with its cloud: both must run the same sync
 * version, or old and new file keys would mix.
 *
 * The comparison is the platform's `createSyncVersionGate`. This module adds
 * what a phone needs around it:
 *
 * - **One check at a time.** The screen, a background window and the uploads
 *   ask at the same moment. The platform's gate answers the second caller from
 *   its old state, which is open, while the first still waits.
 * - **No sync before the cloud has answered once.** The platform's gate starts
 *   open. A phone that cannot learn the cloud's version reports that instead
 *   of syncing on a guess.
 * - **A check that ends.** React Native's `fetch` has no timeout of its own,
 *   and one request that hangs would hold every sync.
 */
import {
  createSyncVersionGate,
  type SyncVersionGateState,
  type SyncVersionMismatchError,
} from "@starkeep/sync-engine";
import { abortAfter, EXPIRED, raceDeadline, type Timers } from "../deadline";

/** How long one answer holds. */
export const VERSION_POLL_MS = 60_000;

/** How long one request to the cloud may take. */
export const HEALTH_TIMEOUT_MS = 10_000;

/** The pauses before asking a cloud again that turned the request away. */
export const HEALTH_RETRY_MS: readonly number[] = [1_000, 3_000];

/** The cloud has not named its sync version since this node opened. */
export class CloudUnansweredError extends Error {
  constructor() {
    super("Photos cannot reach the cloud.");
    this.name = "CloudUnansweredError";
  }
}

export interface VersionGateOptions {
  /** The cloud's health route. */
  readonly url: string;
  readonly fetch: typeof globalThis.fetch;
  /** This phone's sync version. Tests set one; the app runs the platform's. */
  readonly version?: number;
  readonly timers: Timers;
  readonly now?: () => number;
}

export interface VersionGate {
  /**
   * Whether a sync may run. Asks the cloud when the last answer is a minute
   * old, or now, for a person's "Sync now". Throws {@link CloudUnansweredError}
   * until the cloud has answered once.
   */
  allows(options?: { readonly now?: boolean }): Promise<boolean>;
  /** The last answer, without asking. Open until the cloud names another version. */
  state(): SyncVersionGateState;
  /** The cloud refused a sync for its version. */
  block(error: SyncVersionMismatchError): void;
  /** Called whenever the gate opens or closes. Returns an unsubscribe. */
  onChange(listener: (state: SyncVersionGateState) => void): () => void;
  /** Ask now, for the screen. Never throws. */
  check(): Promise<void>;
}

export function createVersionGate(options: VersionGateOptions): VersionGate {
  const { timers } = options;
  const now = options.now ?? (() => Date.now());
  const listeners = new Set<(state: SyncVersionGateState) => void>();
  /** Whether the cloud has named its version, the only answer that counts. */
  let answered = false;
  let checkedAt = 0;
  let checking: Promise<void> | null = null;

  /** One request, bounded, its body included. Answers what the platform's gate reads. */
  async function ask(url: Parameters<typeof fetch>[0]): Promise<Pick<Response, "status" | "json">> {
    const abort = abortAfter(HEALTH_TIMEOUT_MS, timers);
    try {
      const request = (async () => {
        const response = await options.fetch(url, { signal: abort.signal });
        const { status } = response;
        // Only a JSON answer names a version; a login page of a hotel does not.
        const body: unknown = status === 200 ? await response.json() : null;
        return { status, json: async () => body };
      })();
      const outcome = await raceDeadline(request, { ms: HEALTH_TIMEOUT_MS, timers });
      if (outcome === EXPIRED) throw new Error(`no answer within ${HEALTH_TIMEOUT_MS} ms`);
      // Here and not in the request: an answer after the deadline reaches
      // nobody who compares it, so it must not count as one.
      if (outcome.status === 200) answered = true;
      return outcome;
    } finally {
      abort.release();
    }
  }

  /** {@link ask}, again after a pause while the cloud turns the first request away. */
  async function askHealth(url: Parameters<typeof fetch>[0]): ReturnType<typeof ask> {
    try {
      let response = await ask(url);
      for (const pause of HEALTH_RETRY_MS) {
        // After the first answer, a later check that gets none changes nothing.
        if (answered || (response.status !== 429 && response.status !== 503)) break;
        await new Promise<void>((resolve) => timers.setTimeout(resolve, pause));
        response = await ask(url);
      }
      if (response.status !== 200) console.warn(`[sync] the cloud answered ${response.status} for its sync version`);
      return response;
    } catch (err) {
      console.warn(`[sync] could not ask the cloud for its sync version: ${String(err)}`);
      throw err;
    }
  }

  const gate = createSyncVersionGate({
    healthUrl: options.url,
    fetch: askHealth as unknown as typeof globalThis.fetch,
    ...(options.version !== undefined ? { version: options.version } : {}),
    onChange: (state) => {
      console.log(`[sync] ${state.open ? "the sync versions match" : state.message}`);
      for (const listener of listeners) listener(state);
    },
  });

  function checkShared(): Promise<void> {
    checking ??= (async () => {
      try {
        await gate.refresh();
        checkedAt = now();
      } finally {
        checking = null;
      }
    })();
    return checking;
  }

  return {
    async allows({ now: atOnce = false } = {}) {
      // Either way, because a phone's clock can go back.
      if (checking || atOnce || !answered || Math.abs(now() - checkedAt) >= VERSION_POLL_MS) await checkShared();
      if (!answered) throw new CloudUnansweredError();
      return gate.state().open;
    },
    state: () => gate.state(),
    block(error) {
      // A refusal names the cloud's version, so it is an answer too.
      answered = true;
      checkedAt = now();
      gate.block(error);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    check: checkShared,
  };
}
