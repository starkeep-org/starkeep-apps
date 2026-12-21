/**
 * When an open Photos syncs, and on which channel: the owner alone, over a
 * node, a cloud and a phone that this file scripts. `open-app-network.test.ts`
 * runs it over the real node.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelEndListener, SyncChannel } from "../src/node";
import { createOpenAppSync, type ExchangeRequest, type OpenAppSync } from "../src/work/open-app-sync";
import { readPhoneConditions, type NetworkSnapshot } from "../src/work/device-state";
import { FOREGROUND_SYNC_INTERVAL_MS } from "../src/work/foreground-sync";

const DRIVE: SyncChannel = "starkeep-drive";
const PHOTOS: SyncChannel = "photos";
const BOTH = [DRIVE, PHOTOS];

const wifi = (address = "10.0.0.7") => ({ type: "WIFI", isConnected: true, isInternetReachable: true, address });
const mobileData = { type: "CELLULAR", isConnected: true, isInternetReachable: true };
const offline: NetworkSnapshot = { type: "NONE", isConnected: false, isInternetReachable: false };

/** The phone's network now. */
let network: NetworkSnapshot & { address?: string };
let owner: OpenAppSync;
/** Each exchange in the order it started, as `channel trigger`, with `rows` when it left the files. */
let exchanges: string[];
/** What ends the exchanges that a test holds open, by channel. */
let held: Partial<Record<SyncChannel, (() => void)[]>>;
let requests: ExchangeRequest[];
let owed: Set<SyncChannel>;
let listeners: Set<ChannelEndListener>;
let uploads: { state: "stopped" | "running"; starts: number };
let connection: string[];
/** The exchanges recorded before each retry of the grid's missing previews. */
let retriesAfter: number[];
/** Each reading of the network waits for this. */
let readingDelay: Promise<void> | null;

const channelEnded: ChannelEndListener = (channel, settled) => {
  for (const listener of listeners) listener(channel, settled);
};
/** Let every promise that waits on nothing but promises settle. */
const settle = () => vi.advanceTimersByTimeAsync(0);
const ticks = (count: number) => vi.advanceTimersByTimeAsync(count * FOREGROUND_SYNC_INTERVAL_MS);
const finish = async (channel: SyncChannel) => {
  held[channel]!.shift()!();
  await settle();
};
/** Exchanges since the last call. */
const since = () => exchanges.splice(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  network = wifi();
  exchanges = [];
  requests = [];
  held = {};
  owed = new Set();
  listeners = new Set();
  uploads = { state: "stopped", starts: 0 };
  connection = [];
  retriesAfter = [];
  readingDelay = null;
  owner = createOpenAppSync({
    node: {
      uploads: {
        start: async () => {
          uploads = { state: "running", starts: uploads.starts + 1 };
        },
        stop: () => {
          uploads.state = "stopped";
        },
        stats: () => ({ state: uploads.state }) as never,
      },
      onChannelEnd: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      owesChange: (channel) => owed.has(channel),
    },
    async exchange(channel, request) {
      exchanges.push(`${channel} ${request.trigger}${request.downloadFiles ? "" : " rows"}`);
      requests.push(request);
      const waits = held[channel];
      if (waits) await new Promise<void>((resolve) => waits.push(resolve));
    },
    readConditions: (event) =>
      readPhoneConditions(
        {
          network: {
            getNetworkState: async () => {
              const seen = network;
              await readingDelay;
              return seen;
            },
            getIpAddress: async () => network.address ?? "0.0.0.0",
          },
          disk: { readDisk: () => ({ availableBytes: 50, totalBytes: 100 }) },
          power: { getPowerState: async () => ({ batteryLevel: 0.8, batteryState: 1, lowPowerMode: false }) },
        },
        event,
      ),
    retryMissingFiles: () => retriesAfter.push(exchanges.length),
    notices: () => ({ start: () => connection.push("start"), stop: () => connection.push("stop") }),
  });
});
afterEach(() => {
  owner.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Photos open and settled, with nothing recorded yet. */
async function openApp(): Promise<void> {
  owner.enter();
  await settle();
  since();
  connection.length = 0;
}

describe("opening Photos", () => {
  it("asks on both channels at once, Drive's first, and starts the uploads and the connection", async () => {
    held[DRIVE] = [];
    owner.enter();
    await settle();
    // The grid tries its missing previews again once the first exchange ends.
    expect(retriesAfter).toEqual([0]);
    expect(since()).toEqual([`${DRIVE} open`]);
    await finish(DRIVE);
    expect(since()).toEqual([`${PHOTOS} open`]);
    expect(uploads.state).toBe("running");
    expect(connection).toEqual(["start"]);
  });

  it("happens once for two events", async () => {
    owner.enter();
    owner.enter();
    await settle();
    expect(since()).toEqual([`${DRIVE} open`, `${PHOTOS} open`]);
  });

  it("asks again on every return, however soon", async () => {
    await openApp();
    owner.leave();
    owner.enter();
    await settle();
    expect(since()).toEqual([`${DRIVE} open`, `${PHOTOS} open`]);
  });
});

describe("a tick", () => {
  it("asks on both channels every 30 seconds while no connection covers them", async () => {
    await openApp();
    await ticks(2);
    expect(since()).toEqual([`${DRIVE} timer`, `${PHOTOS} timer`, `${DRIVE} timer`, `${PHOTOS} timer`]);
  });

  it("sends nothing for an hour while the connection covers settled channels", async () => {
    await openApp();
    owner.onCoverage(BOTH);
    await ticks(120);
    expect(since()).toEqual([]);
    expect(uploads.starts).toBe(1);
  });

  it("asks on a channel that the connection does not cover, and on both once the connection is lost", async () => {
    await openApp();
    owner.onCoverage([DRIVE]);
    await ticks(1);
    expect(since()).toEqual([`${PHOTOS} timer`]);
    owner.onCoverage([]);
    await ticks(1);
    expect(since()).toEqual([`${DRIVE} timer`, `${PHOTOS} timer`]);
  });

  it.each(BOTH)("asks on %s alone after its exchange did not settle, until one does", async (channel) => {
    await openApp();
    owner.onCoverage(BOTH);
    channelEnded(channel, false);
    await ticks(2);
    expect(since()).toEqual([`${channel} timer`, `${channel} timer`]);
    channelEnded(channel, true);
    await ticks(2);
    expect(since()).toEqual([]);
  });

  it("asks on Drive's channel while it owes a preview", async () => {
    await openApp();
    owner.onCoverage(BOTH);
    owed.add(DRIVE);
    await ticks(1);
    expect(since()).toEqual([`${DRIVE} timer`]);
    owed.clear();
    await ticks(1);
    expect(since()).toEqual([]);
  });

  it("goes on reading the network while a long download runs", async () => {
    held[DRIVE] = [];
    owner.enter();
    await settle();
    await ticks(3);
    expect(since()).toEqual([`${DRIVE} open`]);
    network = mobileData;
    await ticks(1);
    expect(uploads.state).toBe("stopped");
  });
});

describe("requests on one channel", () => {
  it("lead to one more exchange after the running one, which they share", async () => {
    await openApp();
    owner.onCoverage(BOTH);
    held[DRIVE] = [];
    const first = owner.request("media-change", [DRIVE]);
    await settle();
    let ended = 0;
    for (let i = 0; i < 3; i += 1) void owner.request("after-derive", [DRIVE]).then(() => (ended += 1));
    await settle();
    expect(since()).toEqual([`${DRIVE} media-change`]);

    await finish(DRIVE);
    await first;
    expect(since()).toEqual([`${DRIVE} after-derive`]);
    expect(ended).toBe(0);
    await finish(DRIVE);
    expect(ended).toBe(3);
    expect(since()).toEqual([]);
  });

  it("do not wait for a long exchange on the other", async () => {
    await openApp();
    held[DRIVE] = [];
    void owner.request("media-change", [DRIVE]);
    await owner.request("media-change", [PHOTOS]);
    expect(since()).toEqual([`${DRIVE} media-change`, `${PHOTOS} media-change`]);
  });

  it("for both channels that wait behind one exchange lead to one on Photos' channel", async () => {
    await openApp();
    held[DRIVE] = [];
    void owner.request("media-change", [DRIVE]);
    await settle();
    void owner.request("timer");
    void owner.request("timer");
    await finish(DRIVE);
    await finish(DRIVE);
    expect(since()).toEqual([`${DRIVE} media-change`, `${DRIVE} timer`, `${PHOTOS} timer`]);
  });

  it("go on after an exchange that threw", async () => {
    await openApp();
    const failing = vi.spyOn(exchanges, "push").mockImplementationOnce(() => {
      throw new Error("no network");
    });
    await owner.request("media-change");
    failing.mockRestore();
    expect(since()).toEqual([`${PHOTOS} media-change`]);
    await owner.request("media-change");
    expect(since()).toEqual([`${DRIVE} media-change`, `${PHOTOS} media-change`]);
  });
});

describe("a metered connection", () => {
  it("moves rows and no files, except for a tap", async () => {
    network = mobileData;
    await openApp();
    await owner.request("media-change");
    await owner.request("button");
    expect(since()).toEqual([
      `${DRIVE} media-change rows`,
      `${PHOTOS} media-change rows`,
      `${DRIVE} button`,
      `${PHOTOS} button`,
    ]);
  });

  it("lets only a tap on it send the files that wait for Wi-Fi", async () => {
    await openApp();
    await owner.request("button", [DRIVE]);
    network = mobileData;
    await owner.request("timer", [DRIVE]);
    await owner.request("button", [DRIVE]);
    const sends = (tapped: boolean) =>
      requests.filter((request) => (request.trigger === "button") === tapped).map((request) => request.sendFiles);
    expect(sends(true)).toEqual([false, true]);
    expect(sends(false)).not.toContain(true);
  });

  it("lets a tap that waits keep its right to files when a tick comes after it", async () => {
    network = mobileData;
    await openApp();
    held[DRIVE] = [];
    void owner.request("timer");
    await settle();
    void owner.request("button");
    await ticks(1);
    await finish(DRIVE);
    expect(since()).toContain(`${DRIVE} button`);
  });
});

describe("a network change", () => {
  it("to another network asks at once, restarts the connection and moves the uploads", async () => {
    await openApp();
    owner.onCoverage(BOTH);
    network = mobileData;
    await owner.onNetwork(mobileData);
    await settle();
    expect(since()).toEqual([`${DRIVE} network rows`, `${PHOTOS} network rows`]);
    expect(connection).toEqual(["stop", "start"]);
    expect(uploads.state).toBe("stopped");

    network = wifi();
    await owner.onNetwork(wifi());
    await settle();
    expect(since()).toEqual([`${DRIVE} network`, `${PHOTOS} network`]);
    expect(uploads.state).toBe("running");
  });

  it("between two Wi-Fi networks counts as one", async () => {
    await openApp();
    network = wifi("192.168.1.20");
    await owner.onNetwork(network);
    await settle();
    expect(since()).toEqual([`${DRIVE} network`, `${PHOTOS} network`]);
  });

  it("that no event reported shows at the next tick, and asks once", async () => {
    await openApp();
    owner.onCoverage(BOTH);
    network = mobileData;
    await ticks(1);
    expect(since()).toEqual([`${DRIVE} network rows`, `${PHOTOS} network rows`]);
    expect(connection).toEqual(["stop", "start"]);
    await ticks(1);
    expect(since()).toEqual([]);
  });

  it("asks once at the tick that finds it, also while no connection covers a channel", async () => {
    await openApp();
    network = mobileData;
    await ticks(1);
    expect(since()).toEqual([`${DRIVE} network rows`, `${PHOTOS} network rows`]);
  });

  it("to no network closes the connection and stops the uploads, until the phone is online again", async () => {
    await openApp();
    owner.onCoverage(BOTH);
    await owner.onNetwork(offline);
    expect(connection).toEqual(["stop"]);
    expect(uploads.state).toBe("stopped");
    expect(since()).toEqual([]);

    await owner.onNetwork(wifi());
    await settle();
    expect(connection).toEqual(["stop", "stop", "start"]);
    expect(uploads.state).toBe("running");
    expect(since()).toEqual([`${DRIVE} network`, `${PHOTOS} network`]);
  });

  it("is not every event that Android sends", async () => {
    await openApp();
    for (let i = 0; i < 20; i += 1) await owner.onNetwork(wifi());
    await settle();
    expect(since()).toEqual([]);
    expect(connection).toEqual([]);
  });

  it("wins over a reading that started before it and still names the lost network", async () => {
    await openApp();
    let answer!: () => void;
    readingDelay = new Promise((resolve) => (answer = resolve));
    await ticks(1);
    await owner.onNetwork(offline);
    answer();
    readingDelay = null;
    await settle();
    expect(connection).toEqual(["stop"]);
    expect(uploads.state).toBe("stopped");
  });
});

describe("the uploads", () => {
  it("get a start only while they are stopped", async () => {
    await openApp();
    await ticks(4);
    expect(uploads.starts).toBe(1);
    // The sync versions stopped matching, and match again.
    uploads.state = "stopped";
    await ticks(1);
    expect(uploads.starts).toBe(2);
  });
});

describe("leaving Photos", () => {
  it("stops the running exchanges, the waiting ones, the ticks, the uploads and the connection", async () => {
    await openApp();
    held = { [DRIVE]: [], [PHOTOS]: [] };
    void owner.request("media-change", [DRIVE]);
    void owner.request("media-change", [PHOTOS]);
    await settle();
    const waiting = owner.request("after-derive");
    since();
    owner.leave();
    await waiting;
    expect(requests.slice(-2).map((r) => r.signal.aborted)).toEqual([true, true]);
    expect(uploads.state).toBe("stopped");
    expect(connection).toEqual(["stop"]);

    await finish(DRIVE);
    await finish(PHOTOS);
    await owner.request("after-derive");
    await owner.onNetwork(mobileData);
    await ticks(5);
    expect(since()).toEqual([]);
    expect(connection).toEqual(["stop"]);
  });

  it("does not follow Drive's stopped exchange with Photos'", async () => {
    held[DRIVE] = [];
    owner.enter();
    await settle();
    owner.leave();
    await finish(DRIVE);
    expect(since()).toEqual([`${DRIVE} open`]);
  });

  it("keeps a quick return behind the exchange that is still stopping", async () => {
    held[DRIVE] = [];
    owner.enter();
    await settle();
    owner.leave();
    owner.enter();
    await settle();
    expect(since()).toEqual([`${DRIVE} open`]);
    await finish(DRIVE);
    expect(since()).toEqual([`${DRIVE} open`]);
    await finish(DRIVE);
    expect(since()).toEqual([`${PHOTOS} open`]);
  });

  it("starts nothing after the phone's conditions come too late", async () => {
    let answer!: () => void;
    readingDelay = new Promise((resolve) => (answer = resolve));
    owner.enter();
    owner.leave();
    answer();
    await settle();
    expect(since()).toEqual([]);
    expect(uploads.starts).toBe(0);
  });

  it("for good stops listening to the node", async () => {
    await openApp();
    owner.close();
    expect(listeners.size).toBe(0);
  });
});

describe("a sign-out", () => {
  it("ends the syncs and the connection before the sign-in service answers, and for good", async () => {
    await openApp();
    held[DRIVE] = [];
    void owner.request("timer", [DRIVE]);
    await settle();
    requests.length = 0;
    let answer!: () => void;
    const signedOut = owner.signOut(() => {
      // Closed by the time the sign-in service is asked.
      expect(connection).toEqual(["stop"]);
      expect(uploads.state).toBe("stopped");
      return new Promise<void>((resolve) => (answer = resolve));
    });
    await finish(DRIVE);
    since();

    // The member leaves and comes back while the phone waits for the answer.
    owner.leave();
    owner.enter();
    await owner.onNetwork(mobileData);
    await ticks(2);
    answer();
    await signedOut;
    owner.leave();
    owner.enter();
    await ticks(10);
    expect(since()).toEqual([]);
    expect(connection).toEqual(["stop"]);
  });

  it("that fails brings them back", async () => {
    await openApp();
    await expect(owner.signOut(async () => Promise.reject(new Error("no Keystore")))).rejects.toThrow("no Keystore");
    await settle();
    expect(connection).toEqual(["stop", "start"]);
    expect(since()).toEqual([`${DRIVE} open`, `${PHOTOS} open`]);
  });

  it("that fails in the background brings them back on the return", async () => {
    await openApp();
    let fail!: (err: Error) => void;
    const signedOut = owner.signOut(() => new Promise((_, reject) => (fail = reject)));
    owner.leave();
    fail(new Error("no Keystore"));
    await expect(signedOut).rejects.toThrow();
    await ticks(1);
    expect(since()).toEqual([]);
    owner.enter();
    await settle();
    expect(connection).toEqual(["stop", "start"]);
    expect(since()).toEqual([`${DRIVE} open`, `${PHOTOS} open`]);
  });
});

describe("an exchange that brings files when the phone leaves Wi-Fi", () => {
  it("stops, and one for rows alone follows", async () => {
    held[DRIVE] = [];
    owner.enter();
    await settle();
    network = mobileData;
    await owner.onNetwork(mobileData);
    expect([requests[0]!.signal.aborted, requests[0]!.movedOffWifi()]).toEqual([true, true]);
    await finish(DRIVE);
    await finish(DRIVE);
    expect(since()).toEqual([`${DRIVE} open`, `${DRIVE} network rows`, `${PHOTOS} network rows`]);
  });

  it("stops too when the phone leaves before the open app has looked at its network", async () => {
    owner.enter();
    void owner.onNetwork(mobileData);
    network = mobileData;
    await settle();
    expect(since().slice(-2)).toEqual([`${DRIVE} network rows`, `${PHOTOS} network rows`]);
  });

  it("goes on when a tap asked for it, and when it brings rows alone", async () => {
    held[DRIVE] = [];
    network = mobileData;
    owner.enter();
    await settle();
    await owner.onNetwork({ ...mobileData, type: "UNKNOWN" });
    expect(requests[0]!.signal.aborted).toBe(false);
    void owner.request("button");
    await finish(DRIVE);
    await owner.onNetwork(mobileData);
    const tapped = requests.find((r) => r.trigger === "button")!;
    expect([tapped.downloadFiles, tapped.signal.aborted]).toEqual([true, false]);
  });

  it("stops too when a tap on Wi-Fi asked for it", async () => {
    await openApp();
    held[DRIVE] = [];
    void owner.request("button");
    await settle();
    // The loss of Wi-Fi can come as a moment without any network.
    await owner.onNetwork(offline);
    network = mobileData;
    await owner.onNetwork(mobileData);
    expect([requests.at(-1)!.signal.aborted, requests.at(-1)!.movedOffWifi()]).toEqual([true, true]);
    await finish(DRIVE);
    await finish(DRIVE);
    expect(since()).toEqual([`${DRIVE} button`, `${DRIVE} network rows`, `${PHOTOS} network rows`]);
  });

  it("takes the right to mobile data from a tap on Wi-Fi that still waits", async () => {
    held[DRIVE] = [];
    owner.enter();
    await settle();
    void owner.request("button");
    // The tap reads the network, and finds Wi-Fi.
    await settle();
    network = mobileData;
    await owner.onNetwork(mobileData);
    await finish(DRIVE);
    await finish(DRIVE);
    expect(since()).toEqual([`${DRIVE} open`, `${DRIVE} network rows`, `${PHOTOS} network rows`]);
    expect(requests.map((request) => request.sendFiles)).toEqual([false, false, false]);
  });

  it("gives a tap on Wi-Fi no right to mobile data when it starts before Photos read the move off Wi-Fi (PHOTOS-MOBSYNC-451)", async () => {
    held[DRIVE] = [];
    owner.enter();
    await settle();
    void owner.request("button");
    // The tap reads the network, and finds Wi-Fi.
    await settle();
    // The phone leaves Wi-Fi, and the sync before the tap ends before Android's event.
    network = mobileData;
    await finish(DRIVE);
    const tap = requests.find((request) => request.trigger === "button");
    expect([tap?.downloadFiles, tap?.sendFiles]).toEqual([false, false]);
  });

  it.each([
    ["the event comes late", "event"],
    ["Android stays silent", "tick"],
  ] as const)(
    "keeps the right to mobile data of a tap that waits and came after the phone left Wi-Fi, when %s (PHOTOS-MOBSYNC-453)",
    async (_case, seen) => {
      held[DRIVE] = [];
      owner.enter();
      await settle();
      // The phone has left Wi-Fi, and nothing has read the network since.
      network = mobileData;
      void owner.request("button");
      await settle();
      if (seen === "event") await owner.onNetwork(mobileData);
      else await ticks(1);
      while (held[DRIVE]!.length > 0) await finish(DRIVE);
      const tap = requests.find((request) => request.trigger === "button");
      expect([tap?.downloadFiles, tap?.sendFiles]).toEqual([true, true]);
    },
  );

  it("goes on when a tap on mobile data asked for it, across a stretch on Wi-Fi", async () => {
    network = mobileData;
    await openApp();
    held[DRIVE] = [];
    void owner.request("button");
    await settle();
    network = wifi();
    await owner.onNetwork(wifi());
    network = mobileData;
    await owner.onNetwork(mobileData);
    await ticks(1);
    expect(requests.at(-1)!.signal.aborted).toBe(false);
  });

  it("reads as left, not as moved, when the member leaves Photos", async () => {
    held[DRIVE] = [];
    owner.enter();
    await settle();
    owner.leave();
    expect([requests[0]!.signal.aborted, requests[0]!.movedOffWifi()]).toEqual([true, false]);
  });
});
