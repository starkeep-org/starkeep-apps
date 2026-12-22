/**
 * When an open Photos syncs, and on which channel.
 *
 * One owner holds the whole schedule: a heartbeat every
 * `FOREGROUND_SYNC_INTERVAL_MS`, one runner per channel, the phone's network
 * and the uploads. Everything that happens to the open app is a call on it, and
 * the owner decides what the call costs. It holds no React and no platform
 * call, so its tests run in Node.
 *
 * **A tick exchanges only on a channel that is due.** A channel is due when no
 * notice connection covers it, when its last exchange did not settle, or when
 * it holds a change that no exchange has carried. The heartbeat itself never
 * stops while the app is open, because one rule for a due channel then covers a
 * lost connection, a busy cloud and an unsent preview, and a tick that finds
 * nothing due sends no request.
 *
 * **The tick also reads the network**, beside Android's events. The events make
 * the reaction quick, and the tick bounds it, so nothing here rests on an event
 * that Android may not send.
 */

import type { ChannelEndListener, MobileUploads, SyncChannel } from "../node";
import type { NetworkSnapshot, PhoneConditions } from "./device-state";
import { createForegroundSyncLoop, mayAutoSync, uploadsMayRun } from "./foreground-sync";
import type { SyncTrigger } from "./sync-trace";

/** Drive's channel first, because photos matter more than captions. */
export const SYNC_CHANNELS: readonly SyncChannel[] = ["starkeep-drive", "photos"];

/** One exchange, as the owner asks for it. */
export interface ExchangeRequest {
  readonly trigger: SyncTrigger;
  /** Aborts when the app leaves the foreground, or as {@link movedOffWifi} says. */
  readonly signal: AbortSignal;
  /**
   * Whether the exchange was stopped because its files must wait for Wi-Fi
   * again. An exchange for rows alone follows it.
   */
  readonly movedOffWifi: () => boolean;
  /** False on a metered connection: rows and labels move, and files wait. */
  readonly downloadFiles: boolean;
  /**
   * Whether the phone's own waiting files go up once this exchange ends: true
   * for a tap on a connection that the uploads may not use by themselves.
   */
  readonly sendFiles: boolean;
}

export interface OpenAppSyncOptions {
  /** The signed-in node, as far as the schedule reads it. */
  readonly node: {
    readonly uploads: Pick<MobileUploads, "start" | "stop" | "stats"> | null;
    onChannelEnd(listener: ChannelEndListener): () => void;
    owesChange(channel: SyncChannel): boolean;
  };
  /** Exchange on one channel until it is drained. */
  exchange(channel: SyncChannel, request: ExchangeRequest): Promise<unknown>;
  /** The phone's conditions now, or with the network that an event described. Never rejects. */
  readConditions(event?: NetworkSnapshot): Promise<PhoneConditions>;
  /** Let the grid fetch again the previews it could not fetch, once the next exchange ends. */
  retryMissingFiles(): void;
  /** Builds the connection that carries change notices, on a node whose cloud may offer them. */
  readonly notices?: (sync: OpenAppSync) => NoticeSwitch;
}

/** The connection that carries change notices, open or closed. See `notices.ts`. */
export interface NoticeSwitch {
  start(): void;
  /** Closes the connection at once, one that is still opening included. */
  stop(): void;
}

export interface OpenAppSync {
  /** The app is in the foreground. Asks for changes on every channel at once. */
  enter(): void;
  /** The app left the foreground. Stops the running exchanges and drops the waiting ones. */
  leave(): void;
  /**
   * One exchange on each of these channels, on every channel unless told. An
   * exchange that already runs leads to one more after it, which every request
   * made meanwhile shares. Resolves when the exchange that covers this request
   * ends, whatever its outcome, and at once while the app is not open.
   */
  request(trigger: SyncTrigger, channels?: readonly SyncChannel[]): Promise<void>;
  /** The channels a notice connection covers now. */
  onCoverage(channels: readonly SyncChannel[]): void;
  /** Android reported the network, changed or not. */
  onNetwork(event: NetworkSnapshot): Promise<void>;
  /**
   * {@link leave}, then `run`, which ends the phone's sign-in. Nothing asks the
   * cloud for anything while it runs, nor after it, unless it fails.
   */
  signOut(run: () => Promise<unknown>): Promise<void>;
  /** {@link leave} for good: the node closes. */
  close(): void;
}

/** One exchange at a time on one channel, and at most one waiting behind it. */
interface Runner {
  /** Resolves with the trigger the exchange ran under, or null when it was stopped or dropped. */
  request(trigger: SyncTrigger): Promise<SyncTrigger | null>;
  /**
   * Stop the running exchange if it may download files that nobody asked to
   * spend mobile data on. Answers whether it did. `leftWifi` says that the
   * phone was on Wi-Fi until now, so a tap that runs or waits came there.
   */
  stopFiles(leftWifi: boolean): boolean;
  stop(): void;
}

/** One run of an exchange, as the runner and the exchange share it. */
interface Run {
  readonly trigger: SyncTrigger;
  readonly abort: AbortController;
  /** True until the phone's conditions rule the files out. */
  downloadsFiles: boolean;
  /** Whether a tap on a metered connection asked for it, a decision to spend mobile data. */
  paysForData: boolean;
  movedOffWifi: boolean;
}

function createRunner(run: (current: Run) => Promise<void>): Runner {
  interface Waiting {
    trigger: SyncTrigger;
    readonly ended: Promise<SyncTrigger | null>;
    readonly end: (ran: SyncTrigger | null) => void;
  }
  let running: Run | null = null;
  let waiting: Waiting | null = null;

  async function start(trigger: SyncTrigger): Promise<SyncTrigger | null> {
    const current: Run = {
      trigger,
      abort: new AbortController(),
      downloadsFiles: true,
      paysForData: false,
      movedOffWifi: false,
    };
    running = current;
    try {
      await run(current);
    } finally {
      running = null;
      const next = waiting;
      waiting = null;
      if (next) void start(next.trigger).then(next.end);
    }
    return current.abort.signal.aborted ? null : trigger;
  }

  return {
    request(trigger) {
      if (!running) return start(trigger);
      if (waiting) {
        // A waiting tap stays a tap: the person decided to spend mobile data.
        if (waiting.trigger !== "button") waiting.trigger = trigger;
        return waiting.ended;
      }
      let end!: Waiting["end"];
      const ended = new Promise<SyncTrigger | null>((resolve) => (end = resolve));
      waiting = { trigger, ended, end };
      return ended;
    },
    stopFiles(leftWifi) {
      if (leftWifi && waiting?.trigger === "button") waiting.trigger = "network";
      if (!running?.downloadsFiles || running.paysForData || running.abort.signal.aborted) return false;
      // Without a move, the tap may have come before anything read the network.
      if (running.trigger === "button" && !leftWifi) return false;
      running.movedOffWifi = true;
      running.abort.abort();
      return true;
    },
    stop() {
      running?.abort.abort();
      waiting?.end(null);
      waiting = null;
    },
  };
}

export function createOpenAppSync(options: OpenAppSyncOptions): OpenAppSync {
  const { node } = options;
  let open = false;
  /** Whether the app is in the foreground. It is open there, except from a sign-out on. */
  let foreground = false;
  let signingOut = false;
  let covered: readonly SyncChannel[] = [];
  /** The channels whose last exchange did not settle. */
  const unsettled = new Set<SyncChannel>();
  /** The network as last seen, null for none, and undefined until the first reading after an open. */
  let network: string | null | undefined;
  /** Whether the last network that the open app saw was unmetered. A moment without any changes nothing. */
  let onWifi = false;
  /** Counts what makes a reading in progress worthless: an event, and the app leaving. */
  let readings = 0;

  const unsubscribe = node.onChannelEnd((channel, settled) => {
    if (settled) unsettled.delete(channel);
    else unsettled.add(channel);
  });

  async function run(channel: SyncChannel, current: Run): Promise<void> {
    const { trigger } = current;
    const { signal } = current.abort;
    const { device } = await options.readConditions();
    if (signal.aborted) return;
    const unmetered = mayAutoSync({ nodeReady: true, hasCloud: true, device });
    // A tap is a person deciding to spend their own data, so no condition limits
    // it. A tap that Photos last saw on Wi-Fi came there, and decides nothing
    // about the mobile data that the phone has moved to since.
    const tapped = trigger === "button" && (unmetered || !onWifi);
    current.downloadsFiles = tapped || unmetered;
    current.paysForData = tapped && !unmetered;
    const request: ExchangeRequest = {
      trigger,
      signal,
      movedOffWifi: () => current.movedOffWifi,
      downloadFiles: current.downloadsFiles,
      sendFiles: current.paysForData,
    };
    await options.exchange(channel, request).catch((err: unknown) => {
      console.warn(`[sync] the exchange on ${channel} failed: ${String(err)}`);
    });
  }

  const runners: Record<SyncChannel, Runner> = {
    "starkeep-drive": createRunner((current) => run("starkeep-drive", current)),
    photos: createRunner((current) => run("photos", current)),
  };

  /**
   * Photos' exchange behind the Drive exchange that a request for both waits
   * for. Requests that share the one share the other.
   */
  const photosAfter = new WeakMap<Promise<SyncTrigger | null>, Promise<void>>();

  function requestBoth(trigger: SyncTrigger): Promise<void> {
    const drive = runners["starkeep-drive"].request(trigger);
    let both = photosAfter.get(drive);
    if (!both) {
      both = drive.then(async (ran) => {
        if (ran !== null) await runners.photos.request(ran);
      });
      photosAfter.set(drive, both);
    }
    return both;
  }

  async function request(trigger: SyncTrigger, channels: readonly SyncChannel[] = SYNC_CHANNELS): Promise<void> {
    if (!open) return;
    // A move off Wi-Fi takes the right to mobile data from a tap that waits, so
    // a tap first reads whether the phone has already left Wi-Fi.
    if (trigger === "button" && onWifi) {
      await readPhone();
      if (!open) return;
    }
    if (SYNC_CHANNELS.every((channel) => channels.includes(channel))) await requestBoth(trigger);
    else await Promise.all(channels.map((channel) => runners[channel].request(trigger)));
  }

  /** Start or stop the uploads for these conditions. */
  function applyUploads({ device }: PhoneConditions): void {
    const { uploads } = node;
    if (!uploads) return;
    if (!uploadsMayRun({ nodeReady: true, hasCloud: true, device, foreground: open })) {
      uploads.stop();
      return;
    }
    // Each start asks the cloud for its sync version, so uploads that run get none.
    if (uploads.stats().state !== "stopped") return;
    void uploads.start().catch((err: unknown) => {
      console.warn(`[upload] could not start uploads: ${String(err)}`);
    });
  }

  /** Read the phone and act on it. Answers whether the network changed, or null for a reading out of date. */
  async function readPhone(event?: NetworkSnapshot): Promise<boolean | null> {
    if (event) readings += 1;
    const reading = readings;
    const conditions = await options.readConditions(event);
    if (!open || reading !== readings) return null;
    const before = network;
    network = conditions.networkKey;
    const changed = before !== undefined && before !== network;
    // An event can repeat the network. See `PhoneConditions.networkKey`.
    if (event && !changed && before !== undefined) return false;
    applyUploads(conditions);
    if (network === null) {
      notices?.stop();
      return changed;
    }
    if (changed) {
      // The old network's connection may take minutes to notice that it is dead.
      notices?.stop();
      notices?.start();
    }
    const leftWifi = onWifi && !conditions.device.isUnmetered;
    onWifi = conditions.device.isUnmetered;
    let stopped = false;
    if (!onWifi) {
      for (const channel of SYNC_CHANNELS) stopped = runners[channel].stopFiles(leftWifi) || stopped;
    }
    // Behind a stopped exchange, this one brings the rows that it left.
    if (changed || stopped) void request("network");
    return changed;
  }

  const heartbeat = createForegroundSyncLoop({
    async onTick() {
      const changed = await readPhone();
      // A changed network has asked for every channel already.
      if (changed && network !== null) return;
      const due = SYNC_CHANNELS.filter(
        (channel) => !covered.includes(channel) || unsettled.has(channel) || node.owesChange(channel),
      );
      // Not awaited: a long download must not hold back the next look at the network.
      void request("timer", due);
    },
  });

  function begin(): void {
    if (open || !foreground || signingOut) return;
    open = true;
    heartbeat.start();
    notices?.start();
    // A file that was missing may have reached the cloud meanwhile.
    options.retryMissingFiles();
    void request("open");
    void readPhone();
  }

  function end(): void {
    if (!open) return;
    open = false;
    readings += 1;
    network = undefined;
    onWifi = false;
    heartbeat.stop();
    notices?.stop();
    covered = [];
    for (const runner of Object.values(runners)) runner.stop();
    node.uploads?.stop();
  }

  const sync: OpenAppSync = {
    enter() {
      foreground = true;
      begin();
    },
    leave() {
      foreground = false;
      end();
    },
    request,
    onCoverage(channels) {
      covered = [...channels];
    },
    async onNetwork(event) {
      if (open) await readPhone(event);
    },
    async signOut(run) {
      signingOut = true;
      end();
      try {
        await run();
      } catch (err) {
        signingOut = false;
        begin();
        throw err;
      }
    },
    close() {
      sync.leave();
      unsubscribe();
    },
  };
  const notices = options.notices?.(sync);
  return sync;
}
