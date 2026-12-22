/**
 * Photos on an Android emulator, signed in to a real test cloud.
 *
 * The suite creates a member for this run, uploads one photo as that member to
 * cloud Photos, and runs `maestro/signed-in/arrival.yaml`: a fresh install
 * signs the member in on the cloud's login page, and the photo arrives. Only
 * the cloud held the photo, and its content hash ties the tile to this run.
 *
 * No live cloud accepts an emulator, so the suite needs a disposable test
 * cloud that starkeep-core's `app-cloud-run.ts install --emulators` prepared
 * with Photos. `maestro/README.md` holds the steps.
 */

import { createHash, randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, it } from "vitest";
import {
  acquireRunLock,
  AWS_TESTS_ENABLED,
  cloudAppTokens,
  createRunUser,
  deleteRunUser,
  emulatorCloud,
  readConfig,
  refuseUnlessDisposable,
  REGION,
  releaseRunLock,
  runPaths,
  sessionCookieHeader,
  STACK_PREFIX,
  type TestStackConfig,
} from "@starkeep/e2e-aws";
import { createRecordWithBytes, solidPng, type LdsApp } from "@starkeep/e2e";
import { askAgainWhileBusy } from "../src/auth/busy-cloud";
import { REAL_TIMERS } from "../src/deadline";
import { findEmulator, withoutChromeFirstRun, type Adb } from "./emulator";
import { runFlow } from "./maestro";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const FLOW = join(HERE, "../maestro/signed-in/arrival.yaml");
const PHOTOS = "app.starkeep.photos";
const FLOW_LIMIT_MS = 12 * 60_000;

/** Cloud Photos' data route, called as the member's signed-in page calls it. */
function cloudPhotos(baseUrl: string, cookie: string): LdsApp {
  const ask = askAgainWhileBusy(fetch, REAL_TIMERS);
  const call = (path: string, init?: RequestInit) =>
    ask(`${baseUrl}/apps/photos/api/local-data${path}`, {
      ...init,
      headers: { ...(init?.headers as Record<string, string> | undefined), cookie },
    });
  // Only the upload helper takes this, and it uses nothing but `fetch`.
  return { fetch: call } as unknown as LdsApp;
}

describe.skipIf(!AWS_TESTS_ENABLED)("Photos on an emulator, signed in to a test cloud", () => {
  const paths = runPaths(STACK_PREFIX);
  let holdsPrefix = false;
  let serial: string;
  let adb: Adb;
  let config: TestStackConfig;
  let cloud: string;
  let member: { email: string; password: string } | undefined;
  let passed = false;

  beforeAll(async () => {
    refuseUnlessDisposable(STACK_PREFIX);
    // The emulator first: a missing one fails before the suite touches the cloud.
    ({ serial, adb } = await findEmulator(PHOTOS));
    const note = acquireRunLock(paths, REPO_ROOT);
    if (note) console.log(note);
    holdsPrefix = true;
    cloud = (await emulatorCloud(paths, STACK_PREFIX, REGION)).publicBaseUrl.replace(/\/+$/, "");
    const saved = readConfig(paths);
    if (!saved) throw new Error(`The preparation left no settings in ${paths.dataDir}.`);
    config = saved;
    member = await createRunUser(config.userPoolId, "photos-mobile");
  });

  afterAll(async () => {
    try {
      // A failed run keeps the member, so a person can look at the library.
      if (member && passed) await deleteRunUser(config.userPoolId, member.email);
    } finally {
      if (holdsPrefix) releaseRunLock(paths);
    }
  });

  it("signs in from Settings, and shows a photo that only the cloud held (PHOTOS-MOB-052)", async () => {
    const { email, password } = member!;
    const bytes = solidPng([...randomBytes(3)] as [number, number, number], 64);
    const cookie = sessionCookieHeader(await cloudAppTokens(config, email, password));
    await createRecordWithBytes(cloudPhotos(cloud, cookie), { bytes, fileName: "from-the-cloud.png" });

    const outputDir = join(paths.dataDir, "device-flows", new Date().toISOString().replace(/[:.]/g, "-"));
    await withoutChromeFirstRun(adb, () =>
      runFlow({
        flow: FLOW,
        serial,
        variables: {
          MAESTRO_CLOUD: cloud,
          MAESTRO_CLOUD_HOST: new URL(cloud).hostname,
          MAESTRO_EMAIL: email,
          MAESTRO_PASSWORD: password,
          MAESTRO_PHOTO_HASH: createHash("sha256").update(bytes).digest("hex"),
        },
        secrets: [password],
        outputDir,
        timeoutMs: FLOW_LIMIT_MS,
      }),
    );
    passed = true;
  });
});
