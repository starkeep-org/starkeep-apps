/**
 * The work this app does while it is open: import what the camera roll gained,
 * sync, derive the sizes this device's own photographs need, and register the
 * background window that does the same while it is closed.
 *
 * Moved out of `HomeScreen` when the screen stopped being the only thing on
 * screen. Settings opens over the grid and needs "Sync now", and the work must
 * keep running whatever the person is looking at — so it belongs to neither
 * screen, and both read it from here.
 *
 * Nothing in here draws anything. What a person sees of it is whether a sync is
 * running and why the last one stopped short, and nothing else: the progress
 * counters, the trace and the catch-up description were diagnostics and are
 * gone with the panel that showed them.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking } from "react-native";
import { deviceMedia, mediaLocationGranted, onNetworkChange } from "../platform";
import { shouldAskForMediaLocation } from "../media/original-uri";
import { describeAccess, nextAccessStep, type MediaAccess } from "../media/device-library";
import { mayCatchUp } from "../work/foreground-catchup";
import type { ImportGate } from "../media/import-gate";
import { createDebouncer } from "../work/foreground-sync";
import { createNotices } from "../work/notices";
import { createOpenAppSync, type ExchangeRequest, type OpenAppSync } from "../work/open-app-sync";
import { AppNotAllowedError } from "../auth/app-refusal";
import { CloudUnansweredError } from "../work/version-gate";
import type { UpdateNeeded } from "./UpdateBanner";
import type { UploaderStats } from "@starkeep/sync-engine";
import { registerBackgroundWork } from "../work/background-task";
import { readRealConditions } from "../work/phone-conditions";
import type { SyncChannel } from "../node";
import type { LibraryState, NodeState, StorageState } from "./use-library";

/** Something would not transfer, often a file, which a sync for rows alone never tries. */
const STALLED = "Sync stopped making progress — something could not transfer. It will retry.";

export interface ForegroundWork {
  /** True while a sync is running. */
  readonly syncing: boolean;
  /** Why the last sync stopped short of finishing, or null when it did not. */
  readonly syncError: string | null;
  /**
   * The side that must update before anything syncs, or null while the phone
   * and the cloud run the same sync version, or while neither is known to be
   * behind.
   */
  readonly updateNeeded: UpdateNeeded | null;
  /** What the uploader has left, or null with no cloud. Refreshed at most once a second. */
  readonly uploads: UploaderStats | null;
  /**
   * A sync a person asked for. Unconstrained, unlike the automatic ones: a tap
   * is a person deciding to spend their own data, so it does not wait for
   * Wi-Fi. A tap on Wi-Fi decides no such thing, and its files wait again once
   * the phone leaves Wi-Fi.
   */
  syncNow: () => void;
  /**
   * End the phone's sign-in with `run`. Every sync and the notice connection
   * stop first, because `run` waits for the sign-in service.
   */
  signOut: (run: () => Promise<unknown>) => Promise<void>;
  /**
   * The open-the-app work, on demand: a sync under the automatic rule, and the
   * import pass. Pull-to-refresh calls it, and skips the pass's interval guard,
   * because a person pulling is asking for exactly this now.
   */
  catchUpNow: () => Promise<void>;
  /** Whether this app may read the camera roll; null until asked. */
  readonly mediaAccess: MediaAccess | null;
  /**
   * Ask for the camera roll again: the system dialog when Android will still
   * show one, the app's system settings page when it will not.
   */
  requestMediaAccess: () => Promise<void>;
  /**
   * Whether this library may import yet, or null before the node opens. A
   * fresh library waits for a sign-in and the first pull's rows, or for the
   * person's choice to import without waiting. See `media/import-gate.ts`.
   */
  readonly importGate: ImportGate | null;
  /**
   * Import without waiting for the first pull: the escape hatch on the
   * first-run screen, and on the screen that waits for the pull.
   */
  importWithoutPull: () => void;
}

export function useForegroundWork(
  node: NodeState,
  library: LibraryState,
  storage: StorageState,
): ForegroundWork {
  const [syncing, setSyncing] = useState(false);
  /** True from a tap on "Sync now" until its exchanges end, a wait behind another one included. */
  const [tapped, setTapped] = useState(false);
  /** True while a tap's upload runs. See {@link drainUploads}. */
  const [draining, setDraining] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  /**
   * See {@link ForegroundWork.importGate}. Read again after each round, because
   * the first pull's rows can drain long before its files finish downloading.
   */
  const [importGate, setImportGate] = useState<ImportGate | null>(null);
  /**
   * When this node syncs while the app is open, or null with no cloud. See
   * `work/open-app-sync.ts`.
   */
  const openAppSync = useRef<OpenAppSync | null>(null);
  /** Stops the upload that a tap started, when the app leaves the foreground. */
  const drainAbort = useRef<AbortController | null>(null);
  /** When the last catch-up that actually ran finished. Feeds the interval guard. */
  const catchUpAt = useRef<number | null>(null);
  /** True while a catch-up is deciding or importing, so two cannot overlap. */
  const catchingUpRef = useRef(false);
  /**
   * Whether the duration backfill has reached the end of the camera roll.
   *
   * A ref rather than persisted state, because the pass's own watermark is what
   * persists: this only stops the *repeat asking* within one run of the app, and
   * a relaunch that asks once more costs one media-store query that answers
   * empty. See `backfillVideoDurations`.
   */
  const durationsBackfilled = useRef(false);
  /** Same, for the stills' capture time and orientation. */
  const exifBackfilled = useRef(false);
  const postersBackfilled = useRef(false);
  /** Same, for the placeholder every record paints before its bytes resolve. */
  const thumbHashesBackfilled = useRef(false);
  /**
   * Same, for the rungs this device makes for its own photographs.
   *
   * The one flag here that a completed pass does not settle for good. The others
   * repair a fact about a record that was already imported, so "nothing left"
   * stays true; a derivation sweep that reaches the end of the roll is only
   * current until the next photograph is taken. Its own cursor resets on
   * completion, so a later app open walks again. See `photos/derive-ladder.ts`.
   */
  const renditionsDerived = useRef(false);

  /**
   * A Drive exchange with files, from a tap or from the app's own schedule.
   *
   * One function for both, because an automatic sync that differed from a
   * tapped one would be a second implementation of the only path that matters
   * on this screen, and the difference would show up exactly once, on a
   * handset, as a library that stopped halfway.
   *
   * `syncDrive()`, not `exchange()`: a round carries at most one round's budget,
   * so one tap per round would make a first upload of a real library hundreds
   * of taps.
   */
  const syncDrive = useCallback(async ({ trigger, signal, movedOffWifi }: ExchangeRequest): Promise<void> => {
    if (node.status !== "ready") return;
    setSyncing(true);
    await node.node
      .syncDrive({
        trigger,
        signal,
        onRound: (result, rounds) => {
          // The round that drains the cloud's rows opens a fresh library's
          // import, while this sync keeps downloading files.
          if (!result.hasMore) setImportGate(node.node.importGate());
          // Per round, because the totals cannot answer the
          // question that matters here. `blocked` says something
          // this round *selected* could not be moved — a blob that
          // would not transfer — and it is deliberately kept out
          // of `outboundHasMore`, so a sync that ships rows and
          // moves no bytes looks identical in the totals to one
          // that had no bytes to move.
          console.warn(
            `[sync] trigger=${trigger} round=${rounds} applied=${result.applied} ` +
              `shipped=${result.shipped} elided=${result.elided} ` +
              `landed=${result.landed} ` +
              `blocked=${result.blocked} hasMore=${result.hasMore} ` +
              `outboundHasMore=${result.outboundHasMore} ` +
              `bytesHasMore=${result.bytesHasMore} ` +
              `progressed=${result.progressed}`,
          );
        },
      })
      .then(async (result) => {
        // Every outcome, named. `syncDrive()` has four exits and three
        // of them look alike in its result: the round cap, an abort,
        // and a drained-but-incomplete return all set
        // `complete: false` with `stalled: false`. On a first
        // library sync — where one 10 MB round carries one camera
        // original, so sixty photographs need dozens of rounds —
        // the abort is not the rare case. It fires every time the
        // app loses focus, which is what checking whether the
        // photos arrived does.
        console.warn(
          `[sync] rounds=${result?.rounds} applied=${result?.applied} ` +
            `shipped=${result?.shipped} elided=${result?.elided} ` +
            `complete=${result?.complete} stalled=${result?.stalled} ` +
            `aborted=${signal.aborted}`,
        );
        // A stalled sync is not an error and not a success: the
        // loop stopped because a round achieved nothing while work
        // was still outstanding, which in practice is a transfer
        // that will not go through. Saying nothing would show the
        // same quiet "Sync now" as a completed sync.
        // Ordered most specific first, so a diagnosis always beats
        // the generic "did not finish". An abort leads because it
        // is the only outcome the user caused and the only one
        // whose remedy is simply tapping again. Files that wait
        // for Wi-Fi are no failure, so they get no message.
        setSyncError(
          movedOffWifi()
            ? null
            : signal.aborted
              ? "Sync paused while the app was in the background. It carries on from where it stopped when you come back."
              : result?.stalled
                ? STALLED
                : result?.refusedAuthors?.length
                  ? "Some of this device's records are not reaching the cloud. Sync again to retry."
                  : result?.peerCoverageDegraded
                    ? `The cloud could not report what it holds (${result.peerCoverageDegraded}), so this sync was conservative.`
                    : result && !result.complete
                      ? "Sync stopped before it finished. Tap Sync now to carry on."
                      : null,
        );
        await library.reload();
        storage.refresh();
      })
      .catch((err: unknown) => {
        if (movedOffWifi()) setSyncError(null);
        else {
          const plain = err instanceof CloudUnansweredError || err instanceof AppNotAllowedError;
          setSyncError(plain ? err.message : String(err));
        }
      })
      .finally(() => {
        setSyncing(false);
        // A completed first pull opens a fresh library's import.
        setImportGate(node.node.importGate());
      });
  }, [node, library, storage]);

  /**
   * A tap is a person deciding to spend their own data, so on a metered
   * connection it sends the files too, which otherwise wait for Wi-Fi. A tap on
   * Wi-Fi decides no such thing, even when the phone leaves Wi-Fi meanwhile.
   * Apart from the exchange, which would otherwise hold back every later one
   * for as long as the files take.
   */
  const drainUploads = useCallback(async () => {
    const uploads = node.status === "ready" ? node.node.uploads : null;
    if (!uploads || uploads.stats().state !== "stopped") return;
    const abort = new AbortController();
    drainAbort.current = abort;
    setDraining(true);
    try {
      await uploads.drain({ signal: abort.signal });
    } catch (err) {
      console.warn(`[upload] Sync now could not send files: ${String(err)}`);
    } finally {
      setDraining(false);
      storage.refresh();
    }
  }, [node, storage]);

  /** One exchange on one channel, for the schedule in `work/open-app-sync.ts`. */
  const exchange = useCallback(
    async (channel: SyncChannel, request: ExchangeRequest) => {
      if (node.status !== "ready") return;
      if (channel === "photos") {
        const result = await node.node.syncPhotos(request);
        // The albums on screen follow the library's reload.
        if (result && result.applied > 0) await library.reload();
        return;
      }
      if (request.downloadFiles) {
        await syncDrive(request);
        if (request.sendFiles && !request.signal.aborted) void drainUploads();
        return;
      }
      // Rows and labels alone, on a metered connection. Quiet: no button state
      // and no error line, because the files it leaves are owed, not failed.
      try {
        const result = await node.node.syncDrive(request);
        // Why an earlier sync stopped short no longer holds, except a stall: its file may still not transfer.
        if (result?.complete) setSyncError((shown) => (shown === STALLED ? shown : null));
      } finally {
        // The rows a fresh library's import waits for can all arrive here.
        setImportGate(node.node.importGate());
      }
      await library.reload();
    },
    [node, library, syncDrive, drainUploads],
  );
  /**
   * The latest {@link exchange}, for the schedule, which lives as long as the
   * node: building it again on a new callback would abort the running sync.
   */
  const exchangeRef = useRef(exchange);
  useEffect(() => {
    exchangeRef.current = exchange;
  }, [exchange]);
  const { retryMissingFiles, noteMemberHere } = library;

  useEffect(() => {
    if (node.status !== "ready" || node.node.engine === null) return;
    const { notices: cloud } = node.node;
    const { nodeId } = node.identity;
    const sync = createOpenAppSync({
      node: node.node,
      exchange: (channel, request) => exchangeRef.current(channel, request),
      readConditions: readRealConditions,
      retryMissingFiles,
      ...(cloud ? { notices: (schedule) => createNotices({ cloud, nodeId, sync: schedule, retryMissingFiles }) } : {}),
    });
    openAppSync.current = sync;
    let network: { remove(): void } | null = null;
    const enter = (): void => {
      network ??= onNetworkChange((event) => void sync.onNetwork(event));
      sync.enter();
    };
    const leave = (): void => {
      network?.remove();
      network = null;
      drainAbort.current?.abort();
      // Stopping is cheap — every round has persisted its watermarks — and it
      // is what keeps an unbounded drain from running into the moment the OS
      // freezes the process. The way back exchanges on every channel.
      sync.leave();
    };
    if (AppState.currentState === "active") enter();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") enter();
      else leave();
    });
    return () => {
      subscription.remove();
      leave();
      sync.close();
      openAppSync.current = null;
    };
  }, [node, retryMissingFiles]);

  /**
   * The camera roll changed while the app is open: import what is new, ship
   * its rows, make its sizes, and ship those. Waits for a running catch-up
   * rather than racing its import, by asking again a moment later.
   */
  const mediaChangeRetry = useRef<(() => void) | null>(null);
  const onMediaChange = useCallback(async () => {
    if (node.status !== "ready") return;
    if (catchingUpRef.current) {
      mediaChangeRetry.current?.();
      return;
    }
    catchingUpRef.current = true;
    try {
      const permission = await deviceMedia.getPermissions().catch(() => null);
      if (!permission?.granted) return;
      await library.importQuietly();
      void openAppSync.current?.request("media-change");
      await library.deriveRenditions();
      void openAppSync.current?.request("after-derive");
    } finally {
      catchingUpRef.current = false;
    }
  }, [node, library]);

  /**
   * Bring the library up to date because somebody opened the app.
   *
   * Opening the app is the strongest signal this app ever gets that a person
   * wants their library current. Without this pass, a photograph taken thirty
   * seconds ago would wait for a background window, up to fifteen minutes.
   *
   * The import alone, and the repairs beside it: the sync that belongs to an
   * open app is the schedule's, which asks on every return, without this pass's
   * interval guard. The decision is `mayCatchUp`'s, so every branch of it is
   * tested in Node.
   *
   * `force` skips the interval guard, for a person pulling to refresh.
   */
  const runCatchUp = useCallback(async ({ force = false }: { force?: boolean } = {}) => {
    // Two `active` transitions can arrive while the first pass is still
    // importing, and the interval guard below cannot see a pass that has not
    // finished yet.
    if (catchingUpRef.current) return;
    catchingUpRef.current = true;
    try {
      const permission = await deviceMedia.getPermissions().catch(() => null);
      if (
        !mayCatchUp({
          nodeReady: node.status === "ready",
          mediaPermissionGranted: permission?.granted ?? false,
          lastRunMs: force ? null : catchUpAt.current,
          nowMs: Date.now(),
        })
      ) {
        return;
      }

      const outcome = await library.importQuietly();

      // Rows first. A photograph this pass noticed ships now, rather than after
      // four backfills and a derivation pass, which on a real camera roll is
      // tens of seconds. The sizes derivation makes ship in a second sync,
      // below. `tick.ts` orders import before sync the same way.
      if (outcome?.imported) void openAppSync.current?.request("after-import");

      // One batch of repair per app open, and only while there is repair left.
      // See `backfillVideoDurations`.
      if (!durationsBackfilled.current) {
        durationsBackfilled.current = await library.backfillDurations();
      }

      // The stills' half of the same repair, and the one that decides where a
      // tile sits: the grid is ordered by capture time, and a record with none
      // falls into the bucket at the end. Runs until it reports that it has
      // reached the end of the roll. See `backfillImageExif`.
      if (!exifBackfilled.current) {
        exifBackfilled.current = await library.backfillExif();
      }

      // A video's posters and capture time, for the clips imported before this
      // device made them. Beside the EXIF repair, because the capture time
      // decides where the tile sits too. See `backfillVideoPosters`.
      if (!postersBackfilled.current) {
        postersBackfilled.current = await library.backfillPosters();
      }

      // The placeholder every tile falls back to, for the records this device
      // imported before it could make one. Last of the three, and deliberately:
      // the two above decide where a tile *sits*, which changes what somebody is
      // looking at, and this decides what an unresolved tile paints — an
      // improvement to a grid that is already in the right order.
      //
      // Unlike those two it does not finish in one open, and does not need to.
      // See `MAX_THUMB_HASH_BACKFILL_PASSES`.
      if (!thumbHashesBackfilled.current) {
        thumbHashesBackfilled.current = await library.backfillThumbHashes();
      }

      // The rungs this device's own camera roll needs, which is what makes its
      // grid legible without another node's help. Last of the four, and for the
      // reason the ThumbHash pass gives about the two above it: this improves
      // what a tile paints, and where a tile *sits* is the worse thing to have
      // wrong.
      //
      // Run here and not only in the background window, because the window
      // cannot carry it. Ninety seconds, shared with import and sync, six or
      // seven times a day, is a handful of records — against a camera roll with
      // thousands. See `DERIVE_RECORDS_PER_OPEN`.
      if (!renditionsDerived.current) {
        renditionsDerived.current = await library.deriveRenditions();
      }

      // The assets the import watermark can never reach. Run on every catch-up
      // rather than once per launch, because the pass costs ten media-store
      // probes and a screenshot taken while the app is open would otherwise wait
      // for a relaunch to be noticed. The catch-up's own interval guard is what
      // bounds how often that happens. See `importNullModified`.
      await library.sweepNullModified();

      // For the rungs derivation just made. If a sync is still running, this
      // one waits behind it and runs when it ends.
      void openAppSync.current?.request("after-derive");

      catchUpAt.current = Date.now();
    } finally {
      catchingUpRef.current = false;
    }
  }, [node, library]);

  /**
   * The latest {@link runCatchUp}, reachable from the subscription below.
   *
   * A ref rather than a dependency, because a new subscription for every new
   * callback would drop a camera-roll change that waits out its debounce.
   */
  const runCatchUpRef = useRef<((options?: { force?: boolean }) => void) | null>(null);
  useEffect(() => {
    runCatchUpRef.current = (options) => void runCatchUp(options);
  }, [runCatchUp]);

  /** The latest {@link onMediaChange}, for the same reason. */
  const onMediaChangeRef = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    onMediaChangeRef.current = onMediaChange;
  }, [onMediaChange]);

  useEffect(() => {
    // While the app is open: an import and a sync a few seconds after the
    // camera roll changes. Background windows are their own thing.
    const mediaChange = createDebouncer(() => void onMediaChangeRef.current?.());
    mediaChangeRetry.current = () => mediaChange.trigger();
    let mediaSubscription: { remove(): void } | null = null;

    const enterForeground = (): void => {
      mediaSubscription ??= deviceMedia.onChange?.(() => mediaChange.trigger()) ?? null;
    };
    const leaveForeground = (): void => {
      mediaChange.cancel();
      mediaSubscription?.remove();
      mediaSubscription = null;
    };

    if (AppState.currentState === "active") enterForeground();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        leaveForeground();
        return;
      }
      enterForeground();
      runCatchUpRef.current?.();
    });
    return () => {
      subscription.remove();
      leaveForeground();
    };
  }, []);

  /**
   * The first pass, run when the node opens rather than when the screen mounts.
   *
   * Mounting is too early: the node takes seconds to open, and a pass that
   * finds `nodeReady` false plans nothing and records nothing. Keyed on
   * readiness, the first pass happens on the launch that needs it most, which is
   * the one where nobody backgrounds the app at all.
   */
  const nodeReady = node.status === "ready";
  const readImportGate = useCallback(() => {
    setImportGate(node.status === "ready" ? node.node.importGate() : null);
  }, [node]);
  useEffect(() => {
    readImportGate();
  }, [readImportGate]);
  const importWithoutPull = useCallback(() => {
    if (node.status !== "ready") return;
    node.node.importWithoutPull();
    readImportGate();
  }, [node, readImportGate]);
  const [mediaAccess, setMediaAccess] = useState<MediaAccess | null>(null);
  /** Whether this launch has shown the system dialog, so it shows at most once. */
  const askedForMedia = useRef(false);
  /** Whether this launch has asked for the location half, so it asks at most once. */
  const askedForLocation = useRef(false);
  const readMediaAccess = useCallback(async () => {
    const permission = await deviceMedia.getPermissions().catch(() => null);
    if (permission) setMediaAccess(describeAccess(permission));
    return permission;
  }, []);

  /**
   * The photo permission, asked for on the first open.
   *
   * The library is the camera roll, so the first thing this app needs from a
   * person is access to it, and a photo app that opens on an empty grid and
   * waits to be told to look has asked for nothing and explained nothing.
   * Asked once per launch at most; a refusal leaves the grid's own prompt,
   * which asks again only when tapped.
   *
   * **Not before the import gate opens.** A fresh library imports nothing until
   * the person signs in and the first pull's rows arrive, or chooses to import
   * without waiting, so a permission dialog before then would ask for
   * something the screen cannot use yet. The first pull is the schedule's, which
   * exchanges as the node opens.
   *
   * The gate usually opens in the middle of that first sync, which goes on
   * downloading files after the rows drain. The pass imports beside it, and its
   * own syncs wait behind it. It skips the interval guard: a pass while the gate
   * was closed may have armed it, and the import is what the person waits for.
   */
  useEffect(() => {
    if (!nodeReady || importGate !== "open") return;
    void (async () => {
      const permission = await readMediaAccess();
      const access = permission ? describeAccess(permission) : null;
      let granted = permission?.granted === true;
      if (nextAccessStep(access, "open", askedForMedia.current) === "ask") {
        askedForMedia.current = true;
        const answered = await deviceMedia.requestPermissions().catch(() => null);
        if (answered) setMediaAccess(describeAccess(answered));
        granted = answered?.granted === true;
      }
      // The location half of the photos permission, which a phone that granted
      // media access before this app declared it has never been asked for.
      // Without it every import loses its GPS. See `media/original-uri.ts`.
      if (
        shouldAskForMediaLocation({
          mediaGranted: granted,
          locationGranted: mediaLocationGranted(),
          askedThisLaunch: askedForLocation.current,
        })
      ) {
        askedForLocation.current = true;
        await deviceMedia.requestPermissions().catch(() => null);
        console.log(
          `[import] media-location permission ${mediaLocationGranted() ? "granted" : "still not granted"}`,
        );
      }
      runCatchUpRef.current?.({ force: true });
    })();
  }, [nodeReady, importGate, readMediaAccess]);

  // A person who granted access in the system settings comes back through the
  // foreground, and the grid's prompt should go when they do.
  //
  // A background window's sync can complete the first pull too, and the screen
  // should open the import when the person comes back.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      readImportGate();
      void readMediaAccess();
    });
    return () => subscription.remove();
  }, [readMediaAccess, readImportGate]);

  const requestMediaAccess = useCallback(async () => {
    if (nextAccessStep(mediaAccess, "prompt", askedForMedia.current) === "open-settings") {
      await Linking.openSettings();
      return;
    }
    const answered = await deviceMedia.requestPermissions().catch(() => null);
    if (!answered) return;
    setMediaAccess(describeAccess(answered));
    if (answered.granted) runCatchUpRef.current?.();
  }, [mediaAccess]);

  /**
   * Ask the OS for the background window once per launch. Registering again is
   * harmless, and a launch that skipped it would leave a reinstalled app with no
   * window at all until something else asked.
   */
  useEffect(() => {
    void registerBackgroundWork().catch((err: unknown) =>
      console.warn(`[background] registration failed: ${String(err)}`),
    );
  }, []);

  // Asked when the node opens and on every return to the app, beside the
  // catch-up: its sync asks too, but waits for an import that can take long.
  const [updateNeeded, setUpdateNeeded] = useState<UpdateNeeded | null>(null);
  useEffect(() => {
    const version = node.status === "ready" ? node.node.syncVersion : null;
    if (!version) {
      setUpdateNeeded(null);
      return;
    }
    const read = (): void => {
      const state = version.state();
      setUpdateNeeded(state.open ? null : state.update);
    };
    read();
    const unsubscribe = version.onChange(read);
    if (AppState.currentState === "active") void version.check();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void version.check();
    });
    return () => {
      unsubscribe();
      subscription.remove();
    };
  }, [node]);

  // The uploader reports every transfer; the screen needs a second's worth.
  const [uploadStats, setUploadStats] = useState<UploaderStats | null>(null);
  useEffect(() => {
    if (node.status !== "ready" || node.node.uploads === null) {
      setUploadStats(null);
      return;
    }
    const uploads = node.node.uploads;
    setUploadStats(uploads.stats());
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = uploads.onChange(() => {
      timer ??= setTimeout(() => {
        timer = null;
        setUploadStats(uploads.stats());
      }, 1_000);
    });
    return () => {
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    };
  }, [node]);

  const syncNow = useCallback(() => {
    const sync = openAppSync.current;
    if (!sync) return;
    setTapped(true);
    noteMemberHere();
    void sync.request("button").finally(() => setTapped(false));
  }, [noteMemberHere]);
  const signOut = useCallback(async (run: () => Promise<unknown>) => {
    const sync = openAppSync.current;
    if (sync) await sync.signOut(run);
    else await run();
  }, []);
  const catchUpNow = useCallback(() => {
    noteMemberHere();
    void openAppSync.current?.request("open");
    return runCatchUp({ force: true });
  }, [noteMemberHere, runCatchUp]);

  return {
    syncing: syncing || tapped || draining,
    syncError,
    updateNeeded,
    uploads: uploadStats,
    syncNow,
    signOut,
    catchUpNow,
    mediaAccess,
    requestMediaAccess,
    importGate,
    importWithoutPull,
  };
}
