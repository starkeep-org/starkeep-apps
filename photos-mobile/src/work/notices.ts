/**
 * Change notices for an open Photos: the cloud tells the phone that a channel
 * changed, and the phone asks for the change at once.
 *
 * The connection itself is protocol-primitives' `notices` module, the same code
 * that a computer and a browser copy run. This file keeps the phone's side.
 */

import {
  DEPLOYMENT_SETTINGS_ROUTE,
  PUSH_TICKET_ROUTE,
  type CloudTokenSource,
  type NoticeConnectionOptions,
  type PushSettings,
  type PushTicketResponse,
} from "@starkeep/protocol-primitives";
import { withDeadline, type Timers } from "../deadline";

/** What the notice connection asks of the cloud. */
export type NoticeCloud = Required<Pick<NoticeConnectionOptions, "readPushSettings" | "requestTicket">>;

/** How long each question to the cloud may take. React Native's `fetch` has no limit of its own. */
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
