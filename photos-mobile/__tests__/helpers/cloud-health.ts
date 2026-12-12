/**
 * The cloud's public health route, as a node's `cloud.health` takes it. The
 * cloud runs the phone's own sync version unless a test says otherwise.
 */
import { SYNC_PROTOCOL_VERSION } from "@starkeep/protocol-primitives";
import type { MobileNodeOptions } from "../../src/node";

export interface HealthAnswer {
  /** The cloud's sync version. */
  version: number;
  /** What the route answers instead: a status code, or no answer at all. */
  instead?: number | "offline" | undefined;
  /** What each answer waits for. */
  hold?: Promise<void>;
}

type Health = NonNullable<MobileNodeOptions["cloud"]>["health"];

/**
 * `answer` is read per request, so a test changes it while the node runs.
 * `phoneVersion` is the phone's own sync version, for a release that does not
 * exist yet.
 */
export function cloudHealth(
  answer: HealthAnswer = { version: SYNC_PROTOCOL_VERSION },
  phoneVersion?: number,
): Health & { readonly asked: () => number } {
  let asked = 0;
  return {
    url: "https://d1.cloudfront.net/health",
    fetch: (async () => {
      asked += 1;
      await answer.hold;
      if (answer.instead === "offline") throw new TypeError("Network request failed");
      if (answer.instead !== undefined) return new Response("{}", { status: answer.instead });
      return new Response(JSON.stringify({ status: "ok", syncProtocolVersion: answer.version }));
    }) as typeof globalThis.fetch,
    ...(phoneVersion !== undefined ? { version: phoneVersion } : {}),
    asked: () => asked,
  };
}
