/**
 * What an open Photos does with its notice connection, over a fake cloud and a
 * schedule that only records what it was asked. Core's suites cover the shared
 * connection; `open-app-notices.test.ts` runs both over the real node.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncChannel } from "../src/node";
import { createNotices } from "../src/work/notices";
import type { NoticeSwitch } from "../src/work/open-app-sync";
import { fakeNoticeCloud, type FakeNoticeCloud } from "./helpers/fake-notice-cloud";

const DRIVE: SyncChannel = "starkeep-drive";
const PHOTOS: SyncChannel = "photos";

let cloud: FakeNoticeCloud;
let notices: NoticeSwitch;
/** Each request, as its trigger and channels. */
let requests: string[];
/** When each request came, in seconds since the first notice of a burst. */
let times: number[];
let burstStart: number;
let coverage: readonly SyncChannel[];
let retries: number;
/** What the running exchange waits for. */
let exchange: Promise<void> | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  // The shared connection waits a random part of ten seconds before its first attempt.
  vi.spyOn(Math, "random").mockReturnValue(0);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  cloud = fakeNoticeCloud();
  requests = [];
  times = [];
  burstStart = 0;
  coverage = [];
  retries = 0;
  exchange = undefined;
  notices = createNotices({
    cloud: cloud.cloud,
    nodeId: "phone-a",
    sync: {
      request: async (trigger, channels = []) => {
        requests.push(`${trigger} ${channels.join(",")}`);
        times.push(Math.round((performance.now() - burstStart) / 1000));
        await exchange;
      },
      onCoverage: (channels) => (coverage = channels),
    },
    retryMissingFiles: () => (retries += 1),
    createSocket: cloud.createSocket,
  });
});
afterEach(() => {
  notices.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1_000);
/** Requests since the last call. */
const since = () => requests.splice(0);

/** Connected, with the first catch-up behind it. */
async function listen(): Promise<void> {
  notices.start();
  await seconds(5);
  since();
  times.length = 0;
  retries = 0;
}

describe("a connection that opens", () => {
  it("covers both channels, and asks for what changed before it listened", async () => {
    notices.start();
    await seconds(1);
    expect(coverage).toEqual([DRIVE, PHOTOS]);
    expect(requests).toEqual([]);
    await seconds(3);
    expect(since()).toEqual([`catch-up ${DRIVE},${PHOTOS}`]);
    // A file that was missing may have reached the cloud meanwhile.
    expect(retries).toBe(1);
  });

  it("covers no channel once it stops", async () => {
    await listen();
    notices.stop();
    expect(coverage).toEqual([]);
    expect(cloud.open()).toBe(0);
  });
});

describe("a notice", () => {
  beforeEach(listen);

  it("asks on the channel it names, and on no other", async () => {
    cloud.publish(PHOTOS, "rows");
    expect(since()).toEqual([`notice ${PHOTOS}`]);
    cloud.publish(DRIVE, "rows");
    expect(since()).toEqual([`notice ${DRIVE}`]);
    expect(retries).toBe(0);
  });

  it("of this phone's own change asks for nothing", async () => {
    cloud.publish(DRIVE, "rows", "phone-a");
    cloud.publish(DRIVE, "bytes", "phone-a");
    await seconds(60);
    expect(requests).toEqual([]);
  });

  it("that names no origin asks", () => {
    cloud.publish(DRIVE, "rows", null);
    expect(since()).toEqual([`notice ${DRIVE}`]);
  });

  it("of a file lets the grid fetch a missing preview again, before the exchange", async () => {
    cloud.publish(DRIVE, "bytes");
    expect(retries).toBe(1);
    expect(since()).toEqual([`notice ${DRIVE}`]);
    // The files whose notices the cloud held back arrive with one more exchange.
    await seconds(10);
    expect(since()).toEqual([`notice ${DRIVE}`]);
    await seconds(60);
    expect(requests).toEqual([]);
  });
});

describe("a burst of files, as an import on a computer makes", () => {
  beforeEach(listen);

  /** A file every five seconds for two minutes. */
  async function burst(during?: (second: number) => void): Promise<void> {
    burstStart = performance.now();
    for (let second = 0; second < 120; second += 5) {
      during?.(second);
      cloud.publish(DRIVE, "bytes");
      await seconds(5);
    }
  }

  it("leads to exchanges 10, 20 and then 30 seconds apart", async () => {
    await burst();
    expect(times).toEqual([0, 10, 30, 60, 90, 120]);
  });

  it("does so when the phone's clock goes back an hour in the middle", async () => {
    await burst((second) => {
      // Right after an exchange, whose time decides when the next one may start.
      if (second === 10) vi.setSystemTime(Date.now() - 60 * 60_000);
    });
    expect(times).toEqual([0, 10, 30, 60, 90, 120]);
  });

  it("asks for nothing more once the connection stops", async () => {
    cloud.publish(DRIVE, "bytes");
    await seconds(2);
    cloud.publish(DRIVE, "bytes");
    expect(since()).toHaveLength(1);
    notices.stop();
    await seconds(120);
    expect(requests).toEqual([]);
  });

  it("leaves the other channel alone", async () => {
    exchange = new Promise(() => undefined);
    cloud.publish(DRIVE, "bytes");
    since();
    cloud.publish(PHOTOS, "bytes");
    expect(since()).toEqual([`notice ${PHOTOS}`]);
  });
});

describe("a connection that closes while it opens", () => {
  /** Stop `after` milliseconds into an attempt whose steps take a second each. */
  async function stopAfter(after: number): Promise<void> {
    cloud.state.ticketMs = 1_000;
    cloud.state.openMs = 1_000;
    notices.start();
    await vi.advanceTimersByTimeAsync(after);
    notices.stop();
  }

  // The settings, then the ticket, then the socket.
  it.each([500, 1_500, 2_500])("%i ms into it opens nothing that stays open", async (after) => {
    await stopAfter(after);
    const tickets = cloud.asked.tickets.length;
    await seconds(20 * 60);
    expect(cloud.asked.tickets).toHaveLength(tickets);
    expect([cloud.open(), cloud.accepted()]).toEqual([0, 0]);
    expect(coverage).toEqual([]);
    expect(requests).toEqual([]);
  });

  it.each([500, 1_500, 2_500])("%i ms into it opens one connection after a new start", async (after) => {
    await stopAfter(after);
    notices.start();
    await seconds(20);
    expect([cloud.open(), cloud.accepted()]).toEqual([1, 1]);
    expect(coverage).toEqual([DRIVE, PHOTOS]);
    expect(requests).toEqual([`catch-up ${DRIVE},${PHOTOS}`]);
  });
});

it("opens one connection when the old one still closes at the start", async () => {
  await listen();
  notices.stop();
  notices.start();
  await seconds(5);
  expect([cloud.open(), cloud.accepted()]).toEqual([1, 2]);
  expect(coverage).toEqual([DRIVE, PHOTOS]);
});

describe("a phone whose clock is wrong", () => {
  it.each([-3, 3])("by %i hours keeps its connection, with a ticket every ten minutes or more", async (hours) => {
    const requestTicket = cloud.cloud.requestTicket.bind(cloud.cloud);
    // The cloud writes the ticket's times by its own clock.
    cloud.cloud.requestTicket = async (channels) => {
      const ticket = await requestTicket(channels);
      return ticket && { ...ticket, iat: ticket.iat - hours * 3_600, exp: ticket.exp - hours * 3_600 };
    };
    await listen();
    await seconds(60 * 60);
    expect(coverage).toEqual([DRIVE, PHOTOS]);
    const gaps = cloud.asked.tickets.slice(1).map((at, i) => at - cloud.asked.tickets[i]!);
    expect(Math.min(...gaps)).toBeGreaterThan(10 * 60_000);
  });
});
