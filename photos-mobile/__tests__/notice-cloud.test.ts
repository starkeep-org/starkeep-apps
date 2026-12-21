/**
 * What the notice connection asks of the cloud: whether it offers change
 * notices, and a ticket to listen with. The cloud is a scripted `fetch`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REAL_TIMERS } from "../src/deadline";
import { createNoticeCloud, NOTICE_REQUEST_TIMEOUT_MS, type NoticeCloud } from "../src/work/notices";

const CHANNEL_URL = "https://d1.cloudfront.net/apps/starkeep-drive";
const PUSH = { v: 1, endpoint: "abc-ats.iot.us-east-2.amazonaws.com", authorizer: "sktest-push", topicPrefix: "sktest" };
const TICKET = { ticket: "body.signature", iat: 1, exp: 901, channels: ["starkeep-drive", "photos"] };

let answer: () => Promise<Response>;
let requests: { method: string; url: string; body: unknown; signal: AbortSignal }[];
let tokensAsked: ({ minRemainingMs?: number } | undefined)[];
let token: () => Promise<string | null>;
let cloud: NoticeCloud;

beforeEach(() => {
  vi.useFakeTimers();
  requests = [];
  tokensAsked = [];
  token = async () => "id-token";
  cloud = createNoticeCloud({
    channelUrl: CHANNEL_URL,
    fetch: (async (url: string, init: RequestInit) => {
      requests.push({
        method: init.method!,
        url,
        body: init.body === undefined ? undefined : JSON.parse(init.body as string),
        signal: init.signal!,
      });
      return answer();
    }) as typeof globalThis.fetch,
    tokens: {
      current: (asked) => {
        tokensAsked.push(asked);
        return token();
      },
    },
    timers: REAL_TIMERS,
  });
});
afterEach(() => vi.useRealTimers());

const answers = (status: number, body: unknown = {}) => {
  answer = async () => new Response(JSON.stringify(body), { status });
};
const settings = () => cloud.readPushSettings();
const ticket = () => cloud.requestTicket(["starkeep-drive", "photos"]);

describe("the deployment settings", () => {
  it("name the notice service of a cloud that offers change notices", async () => {
    answers(200, { settings: null, push: PUSH });
    expect(await settings()).toEqual(PUSH);
    expect(requests).toMatchObject([{ method: "GET", url: `${CHANNEL_URL}/deployment/settings` }]);
  });

  it("offer none on a cloud from before them, or in a form that a later cloud speaks", async () => {
    answers(200, { settings: { standards: [] } });
    expect(await settings()).toBeNull();
    answers(200, { settings: null, push: { ...PUSH, v: 2 } });
    expect(await settings()).toBeNull();
  });

  it("are a failure to repeat when the cloud does not answer them", async () => {
    for (const status of [401, 403, 429, 503]) {
      answers(status);
      await expect(settings()).rejects.toThrow(String(status));
    }
  });
});

describe("a notice ticket", () => {
  it("names both channels, and rests on a token with ten minutes left", async () => {
    answers(200, TICKET);
    expect(await ticket()).toEqual(TICKET);
    expect(tokensAsked).toEqual([{ minRemainingMs: 10 * 60_000 }]);
    expect(requests).toMatchObject([
      { method: "POST", url: `${CHANNEL_URL}/push/ticket`, body: { channels: ["starkeep-drive", "photos"] } },
    ]);
  });

  it("does not exist on a cloud that lacks the route or refuses it to phones", async () => {
    for (const status of [404, 403]) {
      answers(status);
      expect(await ticket()).toBeNull();
    }
  });

  it("is a failure to repeat when the cloud is busy or refuses the token", async () => {
    for (const status of [401, 429, 500, 503]) {
      answers(status);
      await expect(ticket()).rejects.toThrow(String(status));
    }
  });
});

describe("a cloud that stops answering", () => {
  /** The outcome of `ask` once the limit has passed, and not a moment earlier. */
  async function outcomeOf(ask: () => Promise<unknown>): Promise<unknown> {
    const outcome = vi.fn();
    void ask().then(outcome, (err: Error) => outcome(err.message));
    await vi.advanceTimersByTimeAsync(NOTICE_REQUEST_TIMEOUT_MS - 1);
    expect(outcome).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    return outcome.mock.calls[0]?.[0];
  }

  it("ends each question after ten seconds, and its request with it", async () => {
    answer = () => new Promise(() => undefined);
    for (const ask of [settings, ticket]) {
      expect(await outcomeOf(ask)).toBe("the cloud did not answer in time");
      expect(requests.at(-1)!.signal.aborted).toBe(true);
    }
  });

  it("ends a question whose answer never finishes arriving", async () => {
    answer = async () => ({ ok: true, status: 200, json: () => new Promise(() => undefined) }) as unknown as Response;
    expect(await outcomeOf(ticket)).toBe("the cloud did not answer in time");
  });

  it("sends no request for a ticket when the token arrives too late", async () => {
    let arrive!: (value: string) => void;
    token = () => new Promise((resolve) => (arrive = resolve));
    expect(await outcomeOf(ticket)).toBe("the cloud did not answer in time");
    arrive("id-token");
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toEqual([]);
  });
});
