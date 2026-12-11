import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeVisionConfig } from "@/vision/config";
import { FACE_MODELS } from "@/vision/models";
import { modelsDir } from "@/vision/paths";
import { readScanState, writeScanState } from "@/vision/scan-state";
import {
  currentScanState,
  isScanning,
  startScan,
  stopScan,
  workerBundlePath,
} from "@/vision/scan-controller";
import { emptyScanState } from "@/vision/types";
import { startSweep } from "@/derivation/sweep-controller";
import { requestIngestSweep } from "@/derivation/ingest-watch";
import { POST as scanPost } from "../src/routes/vision/scan";

/**
 * A stand-in for `worker_threads`' Worker, for the tests that need a scan and a
 * derivation sweep to run side by side. The real workers load the face models
 * and sharp; these record the commands they get, exit when asked to stop, and
 * exit on `finish()` as a pass that ran to its end does.
 */
const fakeWorkers = vi.hoisted(() => [] as Array<{ path: string; commands: unknown[]; finish: () => void }>);

vi.mock("node:worker_threads", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:worker_threads")>();
  const { EventEmitter } = await import("node:events");
  class FakeWorker extends EventEmitter {
    readonly path: string;
    readonly commands: unknown[] = [];
    private exited = false;
    constructor(path: string | URL) {
      super();
      this.path = String(path);
      fakeWorkers.push(this);
    }
    postMessage(command: { type: string }): void {
      this.commands.push(command);
      if (command.type === "stop") queueMicrotask(() => this.finish());
    }
    finish(): void {
      if (this.exited) return;
      this.exited = true;
      this.emit("exit", 0);
    }
    terminate(): Promise<number> {
      this.finish();
      return Promise.resolve(0);
    }
  }
  return { ...actual, Worker: FakeWorker, default: { ...actual, Worker: FakeWorker } };
});

/**
 * The scan lifecycle owner.
 *
 * Every refusal here has a distinct status the UI renders differently, and none
 * of them had a test. The controller also owns the one piece of state
 * `scan-state.json` cannot: whether a scan is *actually* running, as opposed to
 * whether a file says so.
 *
 * No worker is spawned. The four refusals below all happen before that, which is
 * the point — a test that had to load 261 MB of weights to check an error
 * message would not get run.
 */

let root: string;
let previousDir: string | undefined;

/** Files of the right size, so `faceModelStatus` reports them installed. */
function installFakeModels(): void {
  mkdirSync(modelsDir(), { recursive: true });
  for (const model of FACE_MODELS) {
    writeFileSync(join(modelsDir(), model.fileName), Buffer.alloc(model.sizeBytes));
  }
}

/** Resets the controllers' cross-module singletons between tests. */
function resetController(): void {
  for (const name of [
    "starkeep.photos.vision.scanController",
    "starkeep.photos.derivation.sweepController",
    "starkeep.photos.derivation.ingestWatch",
  ]) {
    delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for(name)];
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "starkeep-controller-"));
  previousDir = process.env.STARKEEP_DIR;
  process.env.STARKEEP_DIR = root;
  resetController();
});

afterEach(() => {
  resetController();
  if (previousDir === undefined) delete process.env.STARKEEP_DIR;
  else process.env.STARKEEP_DIR = previousDir;
  rmSync(root, { recursive: true, force: true });
});

describe("startScan refusals", () => {
  it("refuses while face detection is off", async () => {
    const result = await startScan();
    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(result.ok === false && result.error).toMatch(/face detection is off/);
  });

  it("refuses without the models, naming which are missing", async () => {
    writeVisionConfig({ faces: { enabled: true, threshold: 0.45, publishLabels: false } });
    const result = await startScan();
    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(result.ok === false && result.error).toContain("scrfd_10g_bnkps.onnx");
    expect(result.ok === false && result.error).toContain("glintr100.onnx");
  });

  it("treats a wrong-size model file as missing", async () => {
    // A truncated download must not present as installed — the failure would
    // otherwise surface as an opaque ONNX load error mid-scan.
    writeVisionConfig({ faces: { enabled: true, threshold: 0.45, publishLabels: false } });
    mkdirSync(modelsDir(), { recursive: true });
    for (const model of FACE_MODELS) {
      writeFileSync(join(modelsDir(), model.fileName), Buffer.alloc(1024));
    }
    const result = await startScan();
    expect(result).toMatchObject({ ok: false, status: 409 });
  });

  it("refuses with a 500 when the worker has not been built", async () => {
    // A different class of problem from the two above: not something the user
    // forgot, something the build did — hence 500, not 409.
    //
    // The bundle path is fixed and has no override (deliberately — see
    // `workerBundlePath`), so the only way to test its absence is to make it
    // absent. Moved aside and restored rather than deleted: on a dev machine
    // this file is a real build output.
    writeVisionConfig({ faces: { enabled: true, threshold: 0.45, publishLabels: false } });
    installFakeModels();

    const bundle = workerBundlePath();
    const stashed = `${bundle}.test-stash`;
    const present = existsSync(bundle);
    if (present) renameSync(bundle, stashed);
    try {
      const result = await startScan();
      expect(result).toMatchObject({ ok: false, status: 500 });
      expect(result.ok === false && result.error).toMatch(/vision:build-worker/);
    } finally {
      if (present) renameSync(stashed, bundle);
    }
  });

  it("spawns nothing on any refusal", async () => {
    // Models absent, so this refuses before it would reach the worker at all.
    writeVisionConfig({ faces: { enabled: true, threshold: 0.45, publishLabels: false } });
    await startScan();
    expect(isScanning()).toBe(false);
  });
});

describe("liveness", () => {
  it("reports not scanning before anything has run", () => {
    expect(isScanning()).toBe(false);
    expect(currentScanState().running).toBe(false);
  });

  it("reconciles a running flag left behind by a killed process", () => {
    // `scan-state.json` is a record, not an authority. A process killed
    // mid-pass leaves `running: true` forever; the controller knows it holds no
    // worker, and without this the Scan card reports a running scan and every
    // start is rejected as a duplicate.
    writeScanState({
      ...emptyScanState(),
      running: true,
      eligible: 100,
      processed: { faces: 42 },
      startedAt: "2026-07-28T00:00:00.000Z",
    });

    const state = currentScanState();
    expect(state.running).toBe(false);
    expect(state.error).toMatch(/interrupted/);
    // The progress it did make is kept — it is still the record of that pass.
    expect(state.processed.faces).toBe(42);
    // And the reconciliation is persisted, not just returned.
    expect(readScanState().running).toBe(false);
  });

  it("leaves a cleanly finished state alone", () => {
    writeScanState({
      ...emptyScanState(),
      running: false,
      eligible: 10,
      processed: { faces: 10 },
      startedAt: "2026-07-28T00:00:00.000Z",
      finishedAt: "2026-07-28T00:01:00.000Z",
    });
    const state = currentScanState();
    expect(state.error).toBeNull();
    expect(state.processed.faces).toBe(10);
  });

  it("stopping when nothing is running is a no-op", () => {
    expect(() => stopScan()).not.toThrow();
    expect(isScanning()).toBe(false);
  });
});

describe("workerBundlePath", () => {
  it("is a fixed, cwd-relative path with no env override", () => {
    // The absence of an override is deliberate: a path Turbopack cannot
    // constant-fold makes it trace the whole project into the route bundle.
    expect(workerBundlePath()).toBe(join(process.cwd(), ".vision", "scan-worker.mjs"));
    process.env.STARKEEP_PHOTOS_VISION_WORKER = "/somewhere/else.mjs";
    try {
      expect(workerBundlePath()).toBe(join(process.cwd(), ".vision", "scan-worker.mjs"));
    } finally {
      delete process.env.STARKEEP_PHOTOS_VISION_WORKER;
    }
  });
});

describe("a scan and the making of previews", () => {
  // Both workers are build outputs under the app's directory, so the app's
  // directory here is a temporary one that holds an empty file for each.
  let appDir: string;

  const scanWorkers = () => fakeWorkers.filter((w) => w.path.endsWith("scan-worker.mjs"));
  const sweepWorkers = () => fakeWorkers.filter((w) => w.path.endsWith("derive-worker.mjs"));

  beforeEach(() => {
    fakeWorkers.length = 0;
    appDir = mkdtempSync(join(tmpdir(), "starkeep-photos-app-"));
    for (const bundle of [".vision/scan-worker.mjs", ".derivation/derive-worker.mjs"]) {
      mkdirSync(join(appDir, bundle, ".."), { recursive: true });
      writeFileSync(join(appDir, bundle), "");
    }
    vi.spyOn(process, "cwd").mockReturnValue(appDir);
    writeVisionConfig({ faces: { enabled: true, threshold: 0.45, publishLabels: false } });
    // Sparse files of the right size: `faceModelStatus` reads only the size.
    mkdirSync(modelsDir(), { recursive: true });
    for (const model of FACE_MODELS) {
      const path = join(modelsDir(), model.fileName);
      writeFileSync(path, "");
      truncateSync(path, model.sizeBytes);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const worker of fakeWorkers) worker.finish();
    rmSync(appDir, { recursive: true, force: true });
  });

  // Expected to fail until STA-246 is fixed: nothing starts a scan for new
  // photos, so their faces wait for the member's next "Scan now".
  it.fails("scans a new photo once its previews are made, without Scan now (PHOTOS-PEOPLE-020)", async () => {
    writeScanState({
      ...emptyScanState(),
      eligible: 3,
      processed: { faces: 3 },
      startedAt: "2026-12-11T09:00:00.000Z",
      finishedAt: "2026-12-11T09:01:00.000Z",
    });

    // The new photo lands, and the data server's change kick starts the
    // sweep that makes its previews.
    void requestIngestSweep();
    await vi.waitFor(() => expect(sweepWorkers()).toHaveLength(1));
    sweepWorkers()[0].finish();

    await vi.waitFor(() => expect(scanWorkers(), "no scan started after the previews").toHaveLength(1));
    expect(scanWorkers()[0].commands[0]).toMatchObject({ type: "start" });
  });

  // Expected to fail until STA-247 is fixed: Photos refuses the scan while
  // previews are being made.
  it.fails("takes Scan now while previews are being made, and starts the scan once they are made (PHOTOS-PEOPLE-023)", async () => {
    expect((await startSweep()).ok).toBe(true);

    const res = await scanPost(
      new Request("http://localhost/api/vision/scan", {
        method: "POST",
        body: JSON.stringify({ action: "start" }),
      }),
    );
    const body = (await res.json()) as { error?: string };
    expect(res.status, body.error).toBe(200);
    expect(JSON.stringify(body)).not.toMatch(/derivation/i);

    sweepWorkers()[0].finish();
    await vi.waitFor(() => expect(scanWorkers(), "no scan started after the previews").toHaveLength(1));
    expect(scanWorkers()[0].commands[0]).toMatchObject({ type: "start" });
  });

  // Expected to fail until STA-248 is fixed: the scan stops for the previews
  // and never starts again.
  it.fails("continues a scan on its own after it yields to new photos' previews (PHOTOS-PEOPLE-024)", async () => {
    expect((await startScan()).ok).toBe(true);
    expect(scanWorkers()).toHaveLength(1);

    // New photos reach the computer from the phone during the scan.
    void requestIngestSweep();
    await vi.waitFor(() => expect(sweepWorkers()).toHaveLength(1));
    expect(scanWorkers()[0].commands).toContainEqual({ type: "stop" });

    sweepWorkers()[0].finish();
    await vi.waitFor(() =>
      expect(scanWorkers(), "the scan did not continue after the previews").toHaveLength(2),
    );
    expect(scanWorkers()[1].commands[0]).toMatchObject({ type: "start" });
  });
});
