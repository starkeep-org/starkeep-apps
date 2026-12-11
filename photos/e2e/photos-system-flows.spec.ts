/**
 * Photos flows that pass through the platform's own surfaces: Drive's Trash, a
 * folder the data server watches, and admin-web's "Delete data". Each row
 * drives the real platform stack that `global-setup.ts` boots in throwaway
 * folders on ephemeral ports.
 *
 * Every test starts from a fresh install of Photos, because the other suites
 * share the stack and leave Photos in states this file must not depend on
 * (`photos-platform.spec.ts` ends with a corrupted secret). The tests do not
 * depend on each other, so the file keeps Playwright's default mode: one
 * failure does not skip the rest.
 */

import { expect, test, type Locator, type Page } from "@playwright/test";
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  eventually,
  installAppViaAdmin,
  solidPng,
  startAppDaemonViaAdmin,
  stopAppDaemonViaAdmin,
  uninstallAppViaAdmin,
} from "@starkeep/e2e";
import { FACE_MODEL_ID } from "../src/vision/models";
import { FACE_SIDECAR_VERSION } from "../src/vision/types";

const adminUrl = () => process.env.E2E_ADMIN_URL!;
const ldsUrl = () => process.env.E2E_LDS_URL!;
const driveUrl = () => process.env.E2E_DRIVE_URL!;
const adminDataDir = () => process.env.E2E_ADMIN_DATA_DIR!;

/** Install Photos anew and start it; returns the URL it serves on. */
async function freshPhotos(): Promise<string> {
  await stopAppDaemonViaAdmin(adminUrl(), "photos").catch(() => {
    /* not running */
  });
  await uninstallAppViaAdmin(adminUrl(), "photos").catch(() => {
    /* not installed */
  });
  await installAppViaAdmin(adminUrl(), "photos");
  const { url } = await startAppDaemonViaAdmin(adminUrl(), "photos");
  return url;
}

/** A fixture folder of its own under the system's temporary folder. */
async function fixtureDir(prefix: string): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), prefix)));
}

/** Add one file with Photos' "Add Photo" and wait for its tile. */
async function addPhoto(page: Page, photosUrl: string, path: string, name: string): Promise<void> {
  await page.goto(photosUrl);
  await expect(page.getByRole("button", { name: "Add Photo" })).toBeVisible({ timeout: 120_000 });
  await page.locator('input[type="file"]').first().setInputFiles(path);
  await expect(page.getByAltText(name).first()).toBeVisible({ timeout: 60_000 });
}

function tileFor(page: Page, recordId: string): Locator {
  return page.locator(`[data-testid="photo-tile"][data-record-id="${recordId}"]`);
}

/** The photos card on admin-web's Dashboard. */
function photosCard(page: Page): Locator {
  return page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByText("Photos", { exact: true }) })
    .first();
}

test.describe("a photo restored from Drive's Trash", () => {
  test("shows its caption under the photo again (PHOTOS-LIB-068)", async ({ page }) => {
    // STA-214: Photos drops the caption when it deletes the photo, so the
    // restored photo comes back without it.
    test.fail();
    test.setTimeout(300_000);
    const name = "grandma-90th.png";
    const caption = "Grandma's 90th";
    const dir = await fixtureDir("photos-e2e-restore-");
    const path = join(dir, name);
    await writeFile(path, solidPng([90, 30, 160], 9));

    const photosUrl = await freshPhotos();
    await addPhoto(page, photosUrl, path, name);

    // Given the member's photo has the caption "Grandma's 90th".
    await page.getByAltText(name).first().click();
    await page.getByRole("button", { name: "Info" }).click();
    const box = page.getByPlaceholder("Add a caption…");
    await expect(box).toBeVisible();
    const saved = page.waitForResponse(
      (r) => r.url().includes("/api/photos/captions/") && r.request().method() === "PUT",
    );
    await box.fill(caption);
    await box.blur();
    expect((await saved).ok()).toBe(true);

    // And the member deleted the photo in Photos…
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByAltText(name)).toHaveCount(0, { timeout: 60_000 });

    // …and restored it from Drive's Trash.
    await page.goto(driveUrl());
    await page.getByRole("button", { name: "Trash", exact: true }).click();
    const row = page.getByRole("row").filter({ hasText: name });
    await row.getByRole("button", { name: "Restore" }).click();
    await expect(row).toHaveCount(0, { timeout: 60_000 });

    // When the member opens the photo in Photos.
    await page.goto(photosUrl);
    await page.getByAltText(name).first().click({ timeout: 120_000 });

    // Then "Grandma's 90th" shows under the photo.
    await expect(page.getByTestId("photo-viewer").getByText(caption, { exact: true })).toBeVisible();

    await rm(dir, { recursive: true, force: true });
  });
});

test.describe("a Live Photo copied into a watched folder", () => {
  test("shows as one photo, with no separate tile for its clip (PHOTOS-IMPORT-009)", async ({
    page,
  }) => {
    // STA-197: the folder watcher registers each file as its own record, and
    // Photos shows the clip as a video of its own.
    test.fail();
    test.setTimeout(300_000);
    const photosUrl = await freshPhotos();

    // A watched folder on the stack's data server, as Drive's "Watch a folder"
    // adds one.
    const dir = await fixtureDir("photos-e2e-watched-");
    const added = await fetch(`${ldsUrl()}/watches`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ directoryPath: dir, recursive: true }),
    });
    expect(added.ok, await added.clone().text()).toBe(true);
    const { watch } = (await added.json()) as { watch: { id: string } };

    try {
      // Given the member has a Live Photo exported as two files. The bytes
      // stand in for the HEIC still and the QuickTime clip: the claimed path
      // decides by the folder's files, and pairing by name needs no content.
      const source = await fixtureDir("photos-e2e-live-photo-");
      const still = join(source, "IMG_0042.HEIC");
      const clip = join(source, "IMG_0042.MOV");
      await writeFile(still, `HEIC still of IMG_0042, ${Date.now()}`);
      await writeFile(clip, `QuickTime clip of IMG_0042, ${Date.now()}`);

      // When the member copies both files into the watched folder.
      await copyFile(still, join(dir, "IMG_0042.HEIC"));
      await copyFile(clip, join(dir, "IMG_0042.MOV"));

      // The watcher has taken in both files once each reports a record.
      const recordOf = async (file: string): Promise<string | undefined> => {
        const res = await fetch(
          `${ldsUrl()}/watches/file-status?path=${encodeURIComponent(join(dir, file))}`,
        );
        const status = (await res.json()) as { synced?: boolean; recordId?: string };
        return status.synced ? status.recordId : undefined;
      };
      const stillId = await eventually(
        async () => {
          const id = await recordOf("IMG_0042.HEIC");
          if (!id) throw new Error("the watcher has not taken in IMG_0042.HEIC yet");
          return id;
        },
        { timeoutMs: 60_000, intervalMs: 500 },
      );
      await eventually(
        async () => {
          const res = await fetch(`${ldsUrl()}/watches/${watch.id}`);
          const { watch: status } = (await res.json()) as {
            watch: { totalFiles: number; syncedFiles: number; state: string };
          };
          if (status.state === "scanning" || status.syncedFiles < status.totalFiles) {
            throw new Error(`the watcher holds ${status.syncedFiles} of ${status.totalFiles} files`);
          }
        },
        { timeoutMs: 60_000, intervalMs: 500 },
      );
      const clipId = await recordOf("IMG_0042.MOV");

      // Then Photos shows one tile for "IMG_0042.HEIC"…
      await page.goto(photosUrl);
      await expect(tileFor(page, stillId)).toHaveCount(1, { timeout: 120_000 });
      // …and the library shows no separate video tile for "IMG_0042.MOV".
      if (clipId) await expect(tileFor(page, clipId)).toHaveCount(0);

      await rm(source, { recursive: true, force: true });
    } finally {
      await fetch(`${ldsUrl()}/watches/${watch.id}`, { method: "DELETE" }).catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
    }
  });
});

test.describe("Delete data before a reinstall", () => {
  test("leaves People with no face groups or names (PHOTOS-PEOPLE-054)", async ({ page }) => {
    // STA-256: "Delete data" leaves Photos' on-device face state behind, so
    // the reinstalled Photos shows the old groups and names.
    test.fail();
    test.setTimeout(600_000);
    const name = "alice-portrait.png";
    const dir = await fixtureDir("photos-e2e-people-");
    const path = join(dir, name);
    await writeFile(path, solidPng([30, 160, 90], 10));

    let photosUrl = await freshPhotos();
    await addPhoto(page, photosUrl, path, name);
    const recordId = (await page
      .getByTestId("photo-tile")
      .filter({ has: page.getByAltText(name) })
      .first()
      .getAttribute("data-record-id"))!;

    // Given a member scanned the library on a computer and named a group
    // "Alice". The harness has no face models, so the test writes what a scan
    // and a rename leave in Photos' on-device folder: the face sidecar and the
    // named group.
    const vision = join(adminDataDir(), "app-local", "photos", "vision");
    await mkdir(join(vision, "faces"), { recursive: true });
    const unit = new Float32Array(512);
    unit[0] = 1;
    const vector = Buffer.from(unit.buffer).toString("base64");
    await writeFile(
      join(vision, "config.json"),
      JSON.stringify({ faces: { enabled: true, threshold: 0.45, publishLabels: false } }),
    );
    await writeFile(
      join(vision, "faces", `${recordId}.json`),
      JSON.stringify({
        v: FACE_SIDECAR_VERSION,
        model: FACE_MODEL_ID,
        processedAt: new Date().toISOString(),
        w: 10,
        h: 10,
        faces: [
          {
            bbox: [2, 2, 6, 6],
            score: 0.99,
            kps: [
              [3, 4],
              [7, 4],
              [5, 5],
              [4, 7],
              [6, 7],
            ],
            embedding: vector,
            personId: "person-alice",
          },
        ],
      }),
    );
    await writeFile(
      join(vision, "people.json"),
      JSON.stringify({
        people: [
          {
            id: "person-alice",
            name: "Alice",
            createdAt: new Date().toISOString(),
            centroid: vector,
            faceCount: 1,
          },
        ],
      }),
    );

    const openPeople = async (): Promise<Locator> => {
      await page.goto(photosUrl);
      await page.getByRole("button", { name: "Settings" }).click();
      await page.getByRole("button", { name: /face recognition/i }).click();
      await page.getByRole("button", { name: /^People\b/ }).click();
      const people = page.getByText("People", { exact: true }).locator("..").locator("..");
      await expect(people).toBeVisible();
      return people;
    };

    // The Given holds: People lists "Alice" before the uninstall.
    await expect((await openPeople()).getByRole("textbox", { name: "Add a name" })).toHaveValue(
      "Alice",
      { timeout: 30_000 },
    );

    // And the local operator has since uninstalled Photos and used "Delete
    // data" on its card.
    await stopAppDaemonViaAdmin(adminUrl(), "photos");
    await uninstallAppViaAdmin(adminUrl(), "photos");
    await page.goto(adminUrl());
    const card = photosCard(page);
    await card.getByRole("button", { name: /^More actions for / }).click();
    await page.getByRole("menuitem", { name: /^Delete data/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox").fill("photos");
    await dialog.getByRole("button", { name: "Delete data", exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });

    // When the local operator installs Photos again and opens People.
    await installAppViaAdmin(adminUrl(), "photos");
    ({ url: photosUrl } = await startAppDaemonViaAdmin(adminUrl(), "photos"));
    const people = await openPeople();

    // Then People says no faces are grouped yet.
    await expect(
      people.getByText(
        "No faces grouped yet. Enable face detection and run a scan from the Face recognition panel.",
      ),
    ).toBeVisible({ timeout: 30_000 });

    await rm(dir, { recursive: true, force: true });
  });
});
