/**
 * The link dialog in a real browser: "Create link" on a computer that is signed
 * in to a cloud.
 *
 * The shared stack has no cloud, so this file starts a data server of its own
 * beside core's stand-in cloud. The stand-in takes a link and keeps no picture.
 * What the page sends with the link is therefore read from its request, and
 * checked as the real cloud checks it.
 */

import { expect, test, type Page } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import {
  createRecordWithBytes,
  installAppDirect,
  startWebServer,
  stopAppDaemonViaAdmin,
  type LdsApp,
  type WebServer,
} from "@starkeep/e2e";
import { checkPreviewPicture } from "../__tests__/core-preview-picture";

const PHOTOS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The parts of core's `@starkeep/testkit` that this file uses. Only the harness can resolve that package. */
interface Testkit {
  startFakeCloud(): Promise<{
    url: string;
    latency: { presignDelayMs: number; exchangeDelayMs: number };
    publicShares(appId: string): Array<{ title: string; linkToken: string }>;
    close(): Promise<void>;
  }>;
  startLocalDataServer(options: { config: Record<string, unknown> }): Promise<{
    url: string;
    starkeepDir: string;
    stop(): Promise<void>;
  }>;
}

let cloud: Awaited<ReturnType<Testkit["startFakeCloud"]>> | undefined;
let lds: Awaited<ReturnType<Testkit["startLocalDataServer"]>> | undefined;
let photos: WebServer | undefined;
let photosApp: LdsApp;

test.beforeAll(async () => {
  test.setTimeout(300_000);
  // Two Photos servers must not run out of one folder.
  await stopAppDaemonViaAdmin(process.env.E2E_ADMIN_URL!, "photos").catch(() => {
    /* not running */
  });
  const harness = createRequire(import.meta.resolve("@starkeep/e2e"));
  const testkit = (await import(pathToFileURL(harness.resolve("@starkeep/testkit")).href)) as Testkit;
  cloud = await testkit.startFakeCloud();
  lds = await testkit.startLocalDataServer({ config: { apiGatewayUrl: cloud.url } });
  const manifest = JSON.parse(await readFile(join(PHOTOS_DIR, "starkeep.manifest.json"), "utf8"));
  photosApp = await installAppDirect(lds.url, manifest, PHOTOS_DIR);
  // Where admin-web leaves an installed app's credentials.
  await mkdir(join(lds.starkeepDir, "app-creds"), { recursive: true });
  await writeFile(
    join(lds.starkeepDir, "app-creds", "photos.json"),
    JSON.stringify({ appId: "photos", hmacSecret: photosApp.hmacSecret, dataServerUrl: lds.url }),
  );
  photos = await startWebServer({
    appDir: PHOTOS_DIR,
    command: join(PHOTOS_DIR, "node_modules/.bin/tsx"),
    args: ["src/serve.ts"],
    env: { STARKEEP_DIR: lds.starkeepDir, STARKEEP_LOCAL_DATA_SERVER_URL: lds.url },
  });
});

test.afterAll(async () => {
  await photos?.stop();
  await lds?.stop();
  await cloud?.close();
});

/** Adds a photo of one colour and opens the dialog for its link. */
async function openLinkDialog(page: Page, name: string, background: string): Promise<string> {
  const bytes = await sharp({ create: { width: 640, height: 480, channels: 3, background } }).png().toBuffer();
  const { record } = await createRecordWithBytes(photosApp, { bytes, fileName: name });
  await page.goto(photos!.url);
  await page.getByAltText(name).first().click();
  await page.getByRole("button", { name: "Share link…" }).click();
  await expect(page.getByRole("dialog").getByLabel("Title visitors see")).toHaveValue(name);
  return record.id;
}

/** Presses "Create link", and answers what the page sent to make the link. */
async function createLink(page: Page): Promise<{ preview?: { recordId: string; bytes: string } }> {
  const sent = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/api/public-links"));
  await page.getByRole("button", { name: "Create link" }).click();
  return (await sent).postDataJSON() as { preview?: { recordId: string; bytes: string } };
}

test("a new link goes out with a picture of its photo (PHOTOS-SHARE-1081)", async ({ page }) => {
  const recordId = await openLinkDialog(page, "sunset.png", "#c81e1e");
  const { preview } = await createLink(page);

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Public link")).toHaveValue(/\/p\/[A-Za-z0-9_-]{22}$/);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  expect(cloud!.publicShares("photos").map((s) => s.title)).toContain("sunset.png");

  expect(preview?.recordId).toBe(recordId);
  const picture = Buffer.from(preview!.bytes, "base64");
  expect(checkPreviewPicture(picture)).toMatchObject({ ok: true, format: "jpeg", width: 640, height: 480 });
  const { dominant } = await sharp(picture).stats();
  expect(dominant.r).toBeGreaterThan(dominant.b + 100);
});

test("a new link goes out with its picture while the photo still uploads (PHOTOS-SHARE-1084)", async ({ page }) => {
  // Far longer than "Create link" waits for a picture.
  cloud!.latency.presignDelayMs = 30_000;
  try {
    const recordId = await openLinkDialog(page, "harbour.png", "#1e8c3c");
    expect((await createLink(page)).preview?.recordId).toBe(recordId);
    await expect(page.getByRole("dialog").getByLabel("Public link")).toHaveValue(/\/p\/[A-Za-z0-9_-]{22}$/);
  } finally {
    cloud!.latency.presignDelayMs = 0;
  }
});

test("a new link goes out without a picture when the picture fails, and the member sees no error (PHOTOS-SHARE-1123)", async ({ page }) => {
  await page.route("**/api/link-picture", (route) => route.fulfill({ status: 502, json: { error: "no" } }));
  await openLinkDialog(page, "pier.png", "#1e1ec8");
  const failed = page.waitForResponse("**/api/link-picture");
  const { preview } = await createLink(page);
  expect((await failed).status()).toBe(502);
  expect(preview).toBeUndefined();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Public link")).toHaveValue(/\/p\/[A-Za-z0-9_-]{22}$/);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  expect(cloud!.publicShares("photos").map((s) => s.title)).toContain("pier.png");
});
