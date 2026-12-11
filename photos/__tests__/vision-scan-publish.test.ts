/**
 * The face labels a scan shares, from the scan's start to the labels on the
 * computer's data server.
 *
 * The real scan controller starts the real scan worker module. A stand-in for
 * `worker_threads` runs that module in this thread and carries the messages
 * both ways, so the controller and the worker each run their own code. A
 * stand-in face engine finds one face per photo, and a fake data server lists
 * the library, serves each photo's preview and holds the labels.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Carries messages between the controller's worker handle and the worker's port. */
const bridge = vi.hoisted(() => ({
  worker: null as null | { emit: (event: string, ...args: unknown[]) => boolean },
  loadWorker: null as null | (() => Promise<unknown>),
}));

vi.mock("node:worker_threads", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:worker_threads")>();
  const { EventEmitter } = await import("node:events");
  const port = Object.assign(new EventEmitter(), {
    postMessage(event: unknown) {
      queueMicrotask(() => bridge.worker?.emit("message", event));
    },
    close() {
      queueMicrotask(() => bridge.worker?.emit("exit", 0));
    },
  });
  class InThreadWorker extends EventEmitter {
    private readonly loaded: Promise<unknown>;
    constructor(_path: string | URL) {
      super();
      bridge.worker = this;
      this.loaded = bridge.loadWorker!();
    }
    postMessage(command: unknown): void {
      void this.loaded.then(() => port.emit("message", command));
    }
    terminate(): Promise<number> {
      return Promise.resolve(0);
    }
  }
  return {
    ...actual,
    Worker: InThreadWorker,
    parentPort: port,
    default: { ...actual, Worker: InThreadWorker, parentPort: port },
  };
});

/** Finds one face in any photo, at the angle `faceAngles` names for its bytes. */
vi.mock("../src/vision/engine/face-engine", async () => {
  const { normalize } = await import("../src/vision/embeddings");
  return {
    FaceEngine: {
      create: async () => ({
        analyze: async () => ({
          width: 640,
          height: 480,
          faces: [
            {
              bbox: [10, 20, 30, 40],
              score: 0.9,
              kps: [
                [1, 1],
                [2, 1],
                [1.5, 2],
                [1, 3],
                [2, 3],
              ],
              // Close to the faces in "beach.jpg" and "party.jpg": Alice.
              embedding: normalize(new Float32Array([Math.cos(0.02), Math.sin(0.02), 0, 0])),
            },
          ],
        }),
        dispose: async () => {},
      }),
    },
  };
});

const dataServer = vi.hoisted(() => ({
  library: [] as string[],
  /** `recordId` → key → values, as the set-valued label write leaves them. */
  labels: new Map<string, Map<string, string[]>>(),
}));

vi.mock("@starkeep/app-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@starkeep/app-client")>();
  return {
    ...actual,
    loadAppCredentials: async () => ({
      appId: "photos",
      hmacSecret: "s",
      dataServerUrl: "http://data.test",
    }),
    signedFetch: async (_creds: unknown, path: string, init?: RequestInit) => {
      if (path === "/data/labels/values" && init?.method === "POST") {
        const { labels } = JSON.parse(String(init.body)) as {
          labels: Array<{ recordId: string; key: string; values: string[] }>;
        };
        for (const { recordId, key, values } of labels) {
          const keys = dataServer.labels.get(recordId) ?? new Map<string, string[]>();
          keys.set(key, values);
          dataServer.labels.set(recordId, keys);
        }
        return Response.json({ ok: true });
      }
      const url = new URL(path, "http://data.test");
      if (url.pathname === "/data/records" && url.searchParams.get("include") === "labels") {
        return Response.json({
          records: dataServer.library.map((id) => ({ id, parent_id: null, labels: [] })),
          nextCursor: null,
        });
      }
      if (url.pathname === "/data/records" && url.searchParams.has("where")) {
        const { id } = JSON.parse(url.searchParams.get("where")!) as { id: string };
        return Response.json({
          records: [
            {
              id,
              stand_ins: {
                sizes: [
                  {
                    fidelity: 1280,
                    role: "smaller",
                    record_id: `${id}-1280`,
                    type: "image/jpeg",
                    size_bytes: 3,
                    placement: "here",
                    url: `http://files.test/${id}-1280`,
                  },
                ],
              },
            },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    },
  };
});

import { assignUnclusteredFaces, facesByPerson, renamePerson } from "@/vision/clustering";
import { writeVisionConfig } from "@/vision/config";
import { encodeEmbedding, normalize } from "@/vision/embeddings";
import { publishFaceLabels } from "@/vision/label-publish";
import { FACE_MODEL_ID, FACE_MODELS } from "@/vision/models";
import { modelsDir } from "@/vision/paths";
import { readPeople } from "@/vision/people";
import { isScanning, startScan, workerBundlePath } from "@/vision/scan-controller";
import { writeFaceSidecar } from "@/vision/sidecars";
import { FACE_SIDECAR_VERSION } from "@/vision/types";
import { signedFetch } from "@starkeep/app-client";

let root: string;
let previousDir: string | undefined;
let madeBundle = false;
let madeBundleDir = false;

/** One face per photo, `angle` radians around the first two axes of a 4-d space. */
function seed(recordId: string, angle: number): void {
  writeFaceSidecar(recordId, {
    v: FACE_SIDECAR_VERSION,
    model: FACE_MODEL_ID,
    processedAt: "2026-12-11T00:00:00.000Z",
    w: 640,
    h: 480,
    faces: [
      {
        bbox: [10, 20, 30, 40],
        score: 0.9,
        kps: [
          [1, 1],
          [2, 1],
          [1.5, 2],
          [1, 3],
          [2, 3],
        ],
        embedding: encodeEmbedding(
          normalize(new Float32Array([Math.cos(angle), Math.sin(angle), 0, 0])),
        ),
        personId: null,
      },
    ],
  });
}

/** Sparse files of the right size, so the controller finds the models installed. */
function installFakeModels(): void {
  mkdirSync(modelsDir(), { recursive: true });
  for (const model of FACE_MODELS) {
    const path = join(modelsDir(), model.fileName);
    writeFileSync(path, "");
    truncateSync(path, model.sizeBytes);
  }
}

/** The records whose `photos/faces` label holds `name`. */
function recordsLabelled(name: string): string[] {
  return [...dataServer.labels]
    .filter(([, keys]) => keys.get("faces")?.includes(name))
    .map(([recordId]) => recordId)
    .sort();
}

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
  root = mkdtempSync(join(tmpdir(), "starkeep-scan-publish-"));
  previousDir = process.env.STARKEEP_DIR;
  process.env.STARKEEP_DIR = root;
  resetController();
  dataServer.library = [];
  dataServer.labels.clear();
  bridge.loadWorker = () => import("../src/vision/engine/scan-worker");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))),
  );
  // The controller refuses to start without the built worker. The stand-in
  // above never reads it, so an empty file is enough; a real build is left alone.
  const bundle = workerBundlePath();
  madeBundle = !existsSync(bundle);
  madeBundleDir = !existsSync(dirname(bundle));
  if (madeBundle) {
    mkdirSync(dirname(bundle), { recursive: true });
    writeFileSync(bundle, "");
  }
});

afterEach(() => {
  if (madeBundleDir) rmSync(dirname(workerBundlePath()), { recursive: true, force: true });
  else if (madeBundle) rmSync(workerBundlePath(), { force: true });
  resetController();
  vi.unstubAllGlobals();
  if (previousDir === undefined) delete process.env.STARKEEP_DIR;
  else process.env.STARKEEP_DIR = previousDir;
  rmSync(root, { recursive: true, force: true });
});

describe("a photo scanned after sharing began", () => {
  // Expected to fail until STA-257 is fixed: the scan shares nothing, so the
  // photo carries no face label until the member next changes a group in
  // People or toggles sharing again.
  it.fails("carries the face label of the person it shows (PHOTOS-PEOPLE-061)", async () => {
    // "beach.jpg" and "party.jpg" scanned, Alice's group named, names shared.
    dataServer.library = ["beach.jpg", "party.jpg"];
    seed("beach.jpg", 0);
    seed("party.jpg", 0.05);
    assignUnclusteredFaces(0.45);
    renamePerson(readPeople()[0]!.id, "Alice");
    writeVisionConfig({ faces: { enabled: true, threshold: 0.45, publishLabels: true } });
    const creds = { appId: "photos", hmacSecret: "s", dataServerUrl: "http://data.test" };
    await publishFaceLabels((path, init) =>
      signedFetch(creds as never, path, init as Parameters<typeof signedFetch>[2]),
    );
    expect(recordsLabelled("Alice")).toEqual(["beach.jpg", "party.jpg"]);

    // "picnic.jpg", which shows Alice, added, and the library scanned.
    dataServer.library = ["beach.jpg", "party.jpg", "picnic.jpg"];
    installFakeModels();
    const started = await startScan();
    expect(started).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(isScanning()).toBe(false), { timeout: 2000 });
    const alice = readPeople().find((person) => person.name === "Alice")!;
    expect(
      (facesByPerson().get(alice.id) ?? []).map((face) => face.recordId).sort(),
      "the scan put picnic.jpg's face in Alice's group",
    ).toEqual(["beach.jpg", "party.jpg", "picnic.jpg"]);

    await vi.waitFor(
      () => expect(recordsLabelled("Alice")).toEqual(["beach.jpg", "party.jpg", "picnic.jpg"]),
      { timeout: 2000 },
    );
  });
});
