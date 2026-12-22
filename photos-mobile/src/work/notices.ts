/**
 * Change notices for an open Photos: the cloud tells the phone that a channel
 * changed, and the phone asks for the change at once.
 *
 * The connection itself is protocol-primitives' `notices` module, the same code
 * that a computer and a browser copy run. This file keeps the phone's side.
 */

import {
  BytesDrainScheduler,
  DEPLOYMENT_SETTINGS_ROUTE,
  NoticeConnection,
  PUSH_TICKET_ROUTE,
  type CloudTokenSource,
  type NoticeConnectionOptions,
  type PushSettings,
  type PushTicketResponse,
} from "@starkeep/protocol-primitives";
import { withDeadline, type Timers } from "../deadline";
import type { SyncChannel } from "../node";
import { SYNC_CHANNELS, type NoticeSwitch, type OpenAppSync } from "./open-app-sync";

/** What the notice connection asks of the cloud. */
export type NoticeCloud = Required<Pick<NoticeConnectionOptions, "readPushSettings" | "requestTicket">>;

/**
 * How long each question to the cloud may take. React Native's `fetch` has no
 * limit of its own (`createClientBuilder` in `OkHttpClientProvider.kt`).
 */
export const NOTICE_REQUEST_TIMEOUT_MS = 10_000;

/**
 * The least life a token needs before the phone asks for a ticket with it. A
 * ticket ends with its token, and the cloud refuses a ticket that ends soon.
 */
export const TICKET_TOKEN_MIN_REMAINING_MS = 10 * 60_000;

/**
 * The cloud's side of the notice connection, over the Drive channel.
 *
 * `fetch` signs each request and adds the ID token. A cloud that refuses the
 * ticket route with 403 offers this phone no notices, as one that answers 404
 * does: the connection then asks again a quarter of an hour later, and not in
 * the growing steps that a busy cloud gets.
 */
export function createNoticeCloud(options: {
  readonly channelUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly tokens: CloudTokenSource;
  readonly timers: Timers;
}): NoticeCloud {
  const { channelUrl, tokens, timers } = options;

  /** Run `ask` within the limit, its token and its answer's body included. */
  async function bounded<T>(ask: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const abort = new AbortController();
    try {
      return await withDeadline(ask(abort.signal), {
        ms: NOTICE_REQUEST_TIMEOUT_MS,
        timers,
        onExpiry: () => new Error("the cloud did not answer in time"),
      });
    } finally {
      // Closes the socket of a request that ran out of time.
      abort.abort();
    }
  }

  return {
    readPushSettings: () =>
      bounded(async (signal) => {
        const res = await options.fetch(`${channelUrl}${DEPLOYMENT_SETTINGS_ROUTE}`, { method: "GET", signal });
        if (!res.ok) throw new Error(`the cloud answered ${res.status} for the deployment's settings`);
        const { push } = (await res.json()) as { push?: PushSettings };
        return push?.v === 1 ? push : null;
      }),
    requestTicket: (channels) =>
      bounded(async (signal) => {
        await tokens.current({ minRemainingMs: TICKET_TOKEN_MIN_REMAINING_MS });
        if (signal.aborted) throw new Error("the cloud did not answer in time");
        const res = await options.fetch(`${channelUrl}${PUSH_TICKET_ROUTE}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channels }),
          signal,
        });
        if (res.status === 404 || res.status === 403) return null;
        if (!res.ok) throw new Error(`the cloud answered ${res.status} for a notice ticket`);
        return (await res.json()) as PushTicketResponse;
      }),
  };
}

const isSyncChannel = (id: string): id is SyncChannel => (SYNC_CHANNELS as readonly string[]).includes(id);

/**
 * The connection of an open Photos: each notice asks for one exchange on the
 * channel it names, and each connect and each renewal for one on every channel
 * it covers.
 *
 * A notice says only that something changed. The phone reads its kind and its
 * origin, and skips one that its own exchange caused. A bytes notice also lets
 * the grid fetch a missing preview again, and a burst of them, such as an import
 * on a computer, leads to exchanges 10, 20 and then 30 seconds apart.
 */
export function createNotices(options: {
  readonly cloud: NoticeCloud;
  /** This phone's node id, which a notice of its own changes names. */
  readonly nodeId: string;
  readonly sync: Pick<OpenAppSync, "request" | "onCoverage">;
  /** See `OpenAppSyncOptions.retryMissingFiles`. */
  readonly retryMissingFiles: () => void;
  /** Only tests set it. The default is the platform's `WebSocket`. */
  readonly createSocket?: NoticeConnectionOptions["createSocket"];
}): NoticeSwitch {
  const { cloud, sync } = options;
  let on = false;
  const drains = new Map(
    SYNC_CHANNELS.map((channel) => [
      channel,
      new BytesDrainScheduler({
        active: () => on,
        drain: () => {
          options.retryMissingFiles();
          return sync.request("notice", [channel]);
        },
        // The phone's wall clock can go back in the middle of a burst.
        now: () => performance.now(),
      }),
    ]),
  );
  const connection = new NoticeConnection({
    ...cloud,
    ...(options.createSocket ? { createSocket: options.createSocket } : {}),
    channels: () => [...SYNC_CHANNELS],
    onCoverage: (channels) => sync.onCoverage(channels.filter(isSyncChannel)),
    onCatchUp: (channels) => {
      // The files whose notices no connection received may be there now.
      options.retryMissingFiles();
      void sync.request("catch-up", channels.filter(isSyncChannel));
    },
    onNotice: (channel, notice) => {
      if (!isSyncChannel(channel) || notice.origin === options.nodeId) return;
      if (notice.kind === "bytes") drains.get(channel)!.onBytesNotice();
      else void sync.request("notice", [channel]);
    },
  });

  return {
    start() {
      on = true;
      connection.start();
    },
    stop() {
      on = false;
      connection.stop();
      for (const drain of drains.values()) drain.stop();
    },
  };
}
