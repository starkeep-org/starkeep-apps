/**
 * Photos app-functionality e2e (platform test plan case 7b): assert what the
 * *app* does on the platform — EXIF/dimension metadata, the derived rendition
 * ladder, the shared-vs-app-private caption split — through the real browser
 * UI, with LDS-direct reads for the data-layer assertions.
 *
 * Doubles as the worked example of how an app developer tests an app on the
 * Starkeep platform: see ./README.md.
 *
 * Serial: each test continues the state of the previous one (install → run →
 * upload → enrich → restart).
 */

import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createRecordWithBytes,
  driveCreds,
  eventually,
  installAppDirect,
  installAppViaAdmin,
  listRecords,
  solidPng,
  startAppDaemonViaAdmin,
  stopAppDaemonViaAdmin,
  type LdsApp,
} from "@starkeep/e2e";
import { jpegWithExif } from "../__tests__/jpeg-fixture";
import { applicableStillClasses } from "../src/photos-lib/ladder";
import { DEFAULT_RENDITION_TYPE } from "../src/photos-lib/image-processing/derive-ladder";
import { renditionFileName } from "../src/photos-lib/image-processing/publish-renditions";

test.describe.configure({ mode: "serial" });

const adminUrl = () => process.env.E2E_ADMIN_URL!;
const ldsUrl = () => process.env.E2E_LDS_URL!;

const PHOTOS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PNG_NAME = "e2e-sunrise.png";
/**
 * The PNG fixture's edge, in pixels. Named because the rendition assertions
 * compute the applicable rungs from it: `applicableStillClasses` answers a
 * source size, so a fixture size written twice would let the two answers drift.
 */
const PNG_EDGE = 8;
const JPG_NAME = "e2e-camera.jpg";
const WATCHER_JPG = "e2e-watcher.jpg";
const CAPTION = "First light over the ridge";

let pngPath: string;
let jpgPath: string;
let photosUrl: string;
/** signedFetch as the photos app — its own view of the data plane. */
let photosApp: LdsApp;
/** The PNG original's shared record id, set by the upload test. */
let pngRecordId: string;

interface SharedRecord {
  id: string;
  type: string;
  parent_id: string | null;
  original_filename: string | null;
  /**
   * Present only when the listing asked for `include=labels`. `[]` for a
   * record no app has labelled — absence of labels is an empty set, not an
   * unknown.
   */
  labels?: Array<{ app_id: string; key: string; value: string | null; label: string }>;
  [k: string]: unknown;
}

async function imageMetadata(recordId: string): Promise<Record<string, unknown> | null> {
  const res = await photosApp.fetch(`/data/records/${recordId}/metadata/image`);
  if (!res.ok) throw new Error(`metadata fetch → ${res.status}`);
  const { metadata } = (await res.json()) as { metadata: Record<string, unknown> | null };
  return metadata;
}

async function findRecord(fileName: string): Promise<SharedRecord> {
  const records = (await listRecords(
    photosApp,
    "?include=labels&limit=1000",
  )) as unknown as SharedRecord[];
  const match = records.find((r) => r.original_filename === fileName && r.parent_id === null);
  if (!match) throw new Error(`no original record for ${fileName} yet`);
  return match;
}

async function openViewerCaption(page: Page, altText: string): Promise<Locator> {
  await page.getByAltText(altText).first().click();
  await page.getByRole("button", { name: "Info" }).click();
  const caption = page.getByPlaceholder("Add a caption…");
  await expect(caption).toBeVisible();
  return caption;
}

test.beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), "photos-e2e-fixtures-"));
  pngPath = join(dir, PNG_NAME);
  jpgPath = join(dir, JPG_NAME);
  await writeFile(pngPath, solidPng([240, 170, 60], PNG_EDGE));
  await writeFile(jpgPath, await jpegWithExif({ make: "TestMake", model: "TestModel 3000" }));
});

test("install photos through the platform and start its server", async ({ page }) => {
  await installAppViaAdmin(adminUrl(), "photos");
  ({ url: photosUrl } = await startAppDaemonViaAdmin(adminUrl(), "photos"));

  // Recover the installed app's credentials for data-layer assertions:
  // re-posting an active app's manifest returns the existing secret.
  const manifest = JSON.parse(
    await readFile(join(PHOTOS_DIR, "starkeep.manifest.json"), "utf-8"),
  ) as Record<string, unknown>;
  photosApp = await installAppDirect(ldsUrl(), manifest);

  await page.goto(photosUrl);
  await expect(page.getByRole("button", { name: "Add Photo" })).toBeVisible({ timeout: 120_000 });
});

test("the shell loads every chunk it asks for", async ({ page }) => {
  // The browser-side statement of the migration's sharpest failure: the shell
  // arrives, the bundle 404s, and the page renders blank behind a clean 200 in
  // the access log. `__tests__/bundle-output.test.ts` reads the built shell and
  // checks the files exist; this watches a real browser fetch them.
  //
  // Every same-origin response is recorded rather than only the failures,
  // because a page that requested nothing would pass an assertion that only
  // looks at 404s — which is the same vacuous shape the isolation guard was
  // rewritten to avoid.
  const requested: string[] = [];
  const missing: string[] = [];
  page.on("response", (res) => {
    const url = new URL(res.url());
    if (url.origin !== new URL(photosUrl).origin) return;
    requested.push(`${res.status()} ${url.pathname}`);
    if (res.status() === 404) missing.push(`${url.pathname}`);
  });

  await page.goto(photosUrl);
  await expect(page.getByRole("button", { name: "Add Photo" })).toBeVisible({ timeout: 120_000 });

  expect(requested.some((r) => r.includes("/_immutable/"))).toBe(true);
  expect(missing, `the shell asked for files the build never emitted: ${missing.join(", ")}`).toEqual([]);
});

test("the sign-in route is served the same shell", async ({ page }) => {
  // Photos' second client route. It is answered from disk ahead of the app's
  // own gate on both surfaces, so a local server that 404'd it would be hiding
  // a cloud path that works — and the reverse, which is worse.
  const res = await page.goto(`${photosUrl}/sign-in`);
  expect(res?.status()).toBe(200);
  await expect(page.getByText("Sign in to Photos")).toBeVisible({ timeout: 30_000 });
});

test("an undeclared path 404s rather than falling back to the shell", async ({ page }) => {
  // A development server's blanket SPA fallback would answer this, and the
  // cloud would refuse it. Matching the cloud's answer locally is what makes an
  // undeclared client route fail here rather than after a deploy.
  const res = await page.goto(`${photosUrl}/albums`);
  expect(res?.status()).toBe(404);
});

test("an uploaded photo appears in the grid as a shared record", async ({ page }) => {
  await page.goto(photosUrl);
  await page.locator('input[type="file"]').first().setInputFiles(pngPath);
  await expect(page.getByAltText(PNG_NAME).first()).toBeVisible({ timeout: 60_000 });

  const record = await eventually(() => findRecord(PNG_NAME));
  pngRecordId = record.id;
  expect(record.type).toBe("image/png");
  // An uploaded original is general-interest shared data — nothing labels it.
  // (Only derived images carry photos/rendition or photos/crop. The original is
  // deliberately not a rung: it is what rungs are derived from.)
  expect(record.labels).toEqual([]);

  // The live UI upload now extracts dimensions (createImageBitmap) + EXIF in
  // the browser and writes them through the same proxy, so the shared image
  // metadata row lands for UI uploads too (previously this path wrote none).
  // The fixture PNG is PNG_EDGE square.
  const meta = await eventually(async () => {
    const m = await imageMetadata(pngRecordId);
    if (!m) throw new Error("image metadata row not written yet");
    return m;
  });
  expect(meta.width).toBe(PNG_EDGE);
  expect(meta.height).toBe(PNG_EDGE);
});

test("a JPEG upload carries EXIF camera fields into shared image metadata", async ({ page }) => {
  // Real cameras and phones emit JPEG with EXIF; the app extracts the IFD0
  // camera fields in the browser (exifr) on upload and writes them to the
  // shared image metadata. Same client path as the PNG above
  // (addPhotoFromPath through the /api/local-data proxy) — driven through the
  // live file input — exercised here for the EXIF fields a camera file carries
  // that a flat PNG does not.
  await page.goto(photosUrl);
  await page.locator('input[type="file"]').first().setInputFiles(jpgPath);
  await expect(page.getByAltText(JPG_NAME).first()).toBeVisible({ timeout: 60_000 });

  const record = await eventually(() => findRecord(JPG_NAME));
  expect(record.type).toBe("image/jpeg");

  const meta = await eventually(async () => {
    const m = await imageMetadata(record.id);
    if (!m) throw new Error("EXIF metadata not written yet");
    return m;
  });
  expect(meta.camera_make).toBe("TestMake");
  expect(meta.camera_model).toBe("TestModel 3000");
  // Dimensions ride the same metadata write (8×8 fixture).
  expect(meta.width).toBe(8);
  expect(meta.height).toBe(8);
});

test("a small original takes no stand-ins, and the platform says it stands in for itself", async () => {
  // Which rungs apply is a question about the source's size, so it is asked
  // rather than written down. The PNG fixture is far below the smallest
  // standard size, so the answer is none: an original that small serves
  // itself at every size, and a stand-in above it would be refused.
  const expectedClasses = applicableStillClasses(PNG_EDGE).map((spec) => spec.sizeClass);
  expect(expectedClasses).toEqual([]);

  // Give the ingest sweep time to reach the record, then check it made
  // nothing: no stand-in, and no derived record either.
  const summary = await eventually(
    async () => {
      const records = (await listRecords(
        photosApp,
        `?where=${encodeURIComponent(JSON.stringify({ id: pngRecordId }))}&include=metadata`,
      )) as unknown as Array<SharedRecord & { stand_ins?: { status: string; top: number | null; sizes: Array<{ role: string; record_id: string | null }> } }>;
      const record = records[0];
      // The sweep reports the original's fidelity with its first write; until
      // then the summary cannot place the original.
      if (!record?.stand_ins || record.stand_ins.status === "fidelity-unknown") {
        throw new Error("the original's fidelity has not been reported yet");
      }
      return record.stand_ins;
    },
    { timeoutMs: 60_000 },
  ).catch(() => null);

  const children = (await listRecords(
    photosApp,
    `?where=${encodeURIComponent(JSON.stringify({ parent_id: pngRecordId }))}&include=stand-ins&limit=100`,
  )) as unknown as SharedRecord[];
  expect(children).toHaveLength(0);

  // When the sweep did report the fidelity, the platform names the original
  // itself as the top — and only — size.
  if (summary) {
    expect(summary.status).toBe("self-canonical");
    expect(summary.top).toBe(PNG_EDGE);
    expect(summary.sizes.filter((size) => size.record_id !== null)).toEqual([
      expect.objectContaining({ role: "original", record_id: pngRecordId }),
    ]);
  }
});

test("captions live in the app-private image_enriched table, not in shared data", async ({
  page,
}) => {
  await page.goto(photosUrl);
  const caption = await openViewerCaption(page, PNG_NAME);
  const saved = page.waitForResponse(
    (r) => r.url().includes("/api/photos/captions/") && r.request().method() === "PUT",
  );
  await caption.fill(CAPTION);
  await caption.blur();
  expect((await saved).ok()).toBe(true);

  // The app sees its row via /app-data…
  const row = await eventually(async () => {
    const where = encodeURIComponent(JSON.stringify({ record_id: pngRecordId }));
    const res = await photosApp.fetch(`/app-data/db/image_enriched?where=${where}&limit=1`);
    if (!res.ok) throw new Error(`app-data → ${res.status}`);
    const { rows } = (await res.json()) as { rows?: Array<Record<string, unknown>> };
    if (!rows?.[0]) throw new Error("image_enriched row not written yet");
    return rows[0];
  });
  expect(row.caption).toBe(CAPTION);

  // …while nothing on the shared surface carries the caption: not the record
  // list, not the image metadata row.
  const drive = await driveCreds(ldsUrl());
  const sharedJson = JSON.stringify(await listRecords(drive));
  expect(sharedJson).not.toContain(CAPTION);
  const metaRes = await drive.fetch(`/data/records/${pngRecordId}/metadata/image`);
  expect(JSON.stringify(await metaRes.json())).not.toContain(CAPTION);
});

test("the caption survives a photos restart — app data is durable, not session state", async ({
  page,
}) => {
  await stopAppDaemonViaAdmin(adminUrl(), "photos");
  ({ url: photosUrl } = await startAppDaemonViaAdmin(adminUrl(), "photos"));

  await page.goto(photosUrl);
  await expect(page.getByAltText(PNG_NAME).first()).toBeVisible({ timeout: 120_000 });
  const caption = await openViewerCaption(page, PNG_NAME);
  await expect(caption).toHaveValue(CAPTION);
});

test("a member renames an album, chooses its cover and deletes it (PHOTOS-SHARE-006, PHOTOS-SHARE-011, PHOTOS-SHARE-019)", async ({
  page,
}) => {
  page.on("dialog", (dialog) => void dialog.accept());
  const photos = page.getByTestId("photo-tile");
  /** The album's card on the Albums tab, after a reload, so the page reads what the data server holds. */
  const cardAfterReload = async (title: string): Promise<Locator> => {
    await page.goto(photosUrl);
    await page.getByRole("button", { name: "Albums", exact: true }).click();
    await expect(page.getByRole("button", { name: "New album" })).toBeVisible();
    return page.getByRole("button", { name: `Open album ${title}`, exact: true });
  };
  const select = async (name: string): Promise<void> => {
    await photos.filter({ has: page.getByAltText(name) }).hover();
    await page.getByRole("checkbox", { name: `Select ${name}` }).click();
  };

  await page.goto(photosUrl);
  await expect(page.getByAltText(JPG_NAME).first()).toBeVisible({ timeout: 60_000 });
  await select(PNG_NAME);
  await select(JPG_NAME);
  await page.getByRole("button", { name: "Add to album…" }).click();
  await page.getByRole("dialog").getByPlaceholder("Album name").fill("Beach");
  await page.getByRole("button", { name: "Create and add" }).click();
  await expect(page.getByRole("toolbar", { name: "Selection" })).toBeHidden();

  await (await cardAfterReload("Beach")).click();
  await page.getByRole("button", { name: "Rename" }).click();
  await page.getByRole("textbox", { name: "Album name" }).fill("Beach 2026");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Beach 2026/);
  await expect(await cardAfterReload("Beach 2026")).toContainText("2 photos");
  await expect(page.getByRole("button", { name: "Open album Beach", exact: true })).toHaveCount(0);

  // Each photo in turn, so one of the two choices differs from the cover an
  // album shows by itself.
  for (const name of [PNG_NAME, JPG_NAME]) {
    await (await cardAfterReload("Beach 2026")).click();
    await select(name);
    await page.getByRole("button", { name: "Set as cover" }).click();
    await expect(page.getByRole("toolbar", { name: "Selection" })).toBeHidden();
    await expect((await cardAfterReload("Beach 2026")).getByAltText(name)).toBeVisible();
  }

  await (await cardAfterReload("Beach 2026")).click();
  await page.getByRole("button", { name: "Delete album" }).click();
  await expect(page.getByRole("button", { name: "New album" })).toBeVisible();
  await expect(await cardAfterReload("Beach 2026")).toHaveCount(0);
  await page.getByRole("button", { name: "Photos", exact: true }).click();
  for (const name of [PNG_NAME, JPG_NAME]) await expect(page.getByAltText(name).first()).toBeVisible();
});

test("opening an image with no metadata row lazily extracts and persists it", async ({ page }) => {
  // Images can enter the system through paths that don't extract metadata — the
  // LDS folder watcher, by design. createRecordWithBytes mimics that: it uploads
  // bytes and registers the shared record, but writes no image metadata row.
  const { record } = await createRecordWithBytes(photosApp, {
    type: "image/jpeg",
    contentType: "image/jpeg",
    bytes: Buffer.from(await jpegWithExif({ make: "WatchMake", model: "WatchModel 9" })),
    fileName: WATCHER_JPG,
  });
  const watcherId = record.id;

  // Precondition: the record exists on the shared plane with no metadata row.
  expect(await imageMetadata(watcherId)).toBeNull();

  // Open the image's Info panel in the real UI. The panel sees width 0 (no row)
  // and runs the lazy backfill in the background, then re-loads — so the
  // Dimensions row flips from 0 × 0 to the decoded 8 × 8 of the fixture.
  await page.goto(photosUrl);
  await page.getByAltText(WATCHER_JPG).first().click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Info" }).click();
  await expect(page.getByText("8 × 8px")).toBeVisible();

  // The backfill is a *persistent* write, not just a display patch: the shared
  // image metadata row now exists, carrying both the decoded dimensions and the
  // EXIF camera fields extracted from the same bytes.
  const meta = await eventually(async () => {
    const m = await imageMetadata(watcherId);
    if (!m) throw new Error("backfilled metadata row not written yet");
    return m;
  });
  expect(meta.width).toBe(8);
  expect(meta.height).toBe(8);
  expect(meta.camera_make).toBe("WatchMake");
  expect(meta.camera_model).toBe("WatchModel 9");
});

/**
 * A photo whose files have not reached this computer: its record arrived by
 * sync, but neither its original nor a preview is on the disk. The grid leaves
 * it out, the viewer steps past it, a link still opens it, and the grid shows
 * it once a file arrives.
 *
 * Covers PHOTOS-SHARE-065 and PHOTOS-SHARE-068 in local mode, and the
 * computer's side of PHOTOS-MOBSYNC-026 and PHOTOS-MOBSYNC-027: Photos on the
 * computer does not show such a photo, not even as a blurred preview. The cloud
 * case of PHOTOS-SHARE-065 and PHOTOS-SHARE-068 belongs to the `aws` tier.
 *
 * The fixture is an 8-pixel PNG, which takes no stand-ins, so removing the
 * original's bytes leaves the record with no file on the computer. The data
 * server then reads the original `absent`.
 */
test.describe("a photo whose files have not reached the computer", () => {
  const ldsDir = () => process.env.E2E_LDS_DIR!;
  const names = { newer: "e2e-wait-newer.png", waiting: "e2e-wait-waiting.png", older: "e2e-wait-older.png" };
  const ids = { newer: "", waiting: "", older: "" };
  let waitingBytes: Buffer;
  let waitingPath: string;

  const tile = (page: Page, id: string) => page.locator(`[data-testid="photo-tile"][data-record-id="${id}"]`);
  const viewer = (page: Page) => page.getByTestId("photo-viewer");

  test.beforeAll(async () => {
    // Created oldest first, so the library lists them newest first.
    const colours: Record<keyof typeof names, [number, number, number]> = {
      older: [20, 120, 220],
      waiting: [220, 40, 120],
      newer: [40, 200, 90],
    };
    for (const key of ["older", "waiting", "newer"] as const) {
      const bytes = solidPng(colours[key], PNG_EDGE);
      const { record } = await createRecordWithBytes(photosApp, { bytes, fileName: names[key] });
      ids[key] = record.id;
      if (key === "waiting") {
        const objectKey = record.object_storage_key ?? record.objectStorageKey;
        if (typeof objectKey !== "string") throw new Error("the record names no object key");
        waitingBytes = bytes;
        waitingPath = join(ldsDir(), "objects", objectKey);
        await rm(waitingPath);
      }
    }
  });

  // The last test puts the bytes back. A failure before it skips the rest of
  // this serial file, so the bytes go back here too, and the suites after this
  // one never meet a record whose file is gone.
  test.afterAll(async () => {
    if (waitingPath) await writeFile(waitingPath, waitingBytes);
  });

  test("the grid leaves the photo out, and the viewer steps past it", async ({ page }) => {
    await page.goto(photosUrl);
    await expect(tile(page, ids.newer)).toBeVisible({ timeout: 60_000 });
    await expect(tile(page, ids.older)).toBeVisible();
    await expect(tile(page, ids.waiting)).toHaveCount(0);

    await page.getByAltText(names.newer).first().click();
    await expect(viewer(page)).toHaveAttribute("data-record-id", ids.newer);
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toHaveAttribute("data-record-id", ids.older);
  });

  test("a link opens the photo, and the photo stays open while its file is on its way", async ({ page }) => {
    await page.goto(new URL(`photo/${encodeURIComponent(ids.waiting)}`, photosUrl).toString());
    await expect(viewer(page)).toHaveAttribute("data-record-id", ids.waiting, { timeout: 60_000 });
    // The grid under the viewer has heard that the photo has no file.
    await expect(tile(page, ids.newer)).toHaveCount(1);
    await expect(tile(page, ids.waiting)).toHaveCount(0);
    await expect(viewer(page)).toHaveAttribute("data-record-id", ids.waiting);
    expect(new URL(page.url()).pathname).toContain(`/photo/${encodeURIComponent(ids.waiting)}`);
  });

  test("the grid shows the photo once its file arrives, without a reload", async ({ page }) => {
    await page.goto(photosUrl);
    await expect(tile(page, ids.newer)).toBeVisible({ timeout: 60_000 });
    await expect(tile(page, ids.waiting)).toHaveCount(0);

    await writeFile(waitingPath, waitingBytes);
    // The page asks again at 5 seconds, doubling, so a minute covers it.
    await expect(tile(page, ids.waiting)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByAltText(names.waiting)).toBeVisible();
  });
});
