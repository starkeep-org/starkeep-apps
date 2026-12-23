/**
 * Platform flows with Photos as the fixture: install consent, daemon
 * lifecycle, cross-app visibility, dedup, data-survival semantics and the HMAC
 * contract, asserted against a real platform stack booted from the sibling
 * starkeep-core checkout.
 *
 * The assertions are about platform surfaces rather than Photos' own features,
 * but every one of them is made through Photos' UI — so this suite lives here,
 * where Photos' selectors change, rather than in core. Core asserts the same
 * platform properties against its own fixture app (`test-apps/probe`), so a
 * deployment without Photos still has them covered.
 *
 * Serial: each test continues the platform state the previous one produced,
 * mirroring the real operator journey install → run → use → uninstall.
 */

import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  eventually,
  solidPng,
  startAppDaemonViaAdmin,
  stopAppDaemonViaAdmin,
  uninstallAppViaAdmin,
} from "@starkeep/e2e";

test.describe.configure({ mode: "serial" });

const adminUrl = () => process.env.E2E_ADMIN_URL!;
const driveUrl = () => process.env.E2E_DRIVE_URL!;
const adminDataDir = () => process.env.E2E_ADMIN_DATA_DIR!;

const CAPTION = "Sunset over the bay";

/**
 * The photos card on the admin Dashboard (Local section).
 *
 * Keyed on `data-slot="card"`, the attribute every dashboard entry carries
 * through admin-web's shared `AppCard`. Naming the card's utility classes is
 * what broke this spec when core restyled the dashboard.
 */
function photosCard(page: Page): Locator {
  return page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByText("Photos", { exact: true }) })
    .first();
}

/**
 * Run one of a card's secondary actions.
 *
 * Stop and Uninstall used to be buttons on the card face. Core's dashboard
 * redesign gave every card a single primary button and moved the rest behind an
 * overflow menu, so they are `menuitem`s now — and the menu renders in a
 * portal, outside the card, which is why the item is looked up on the page.
 */
async function cardMenuAction(page: Page, card: Locator, label: string): Promise<void> {
  await card.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: label, exact: true }).click();
}

async function openPhotosViewerCaption(page: Page): Promise<Locator> {
  await page.getByAltText("sunset.png").first().click();
  await page.getByRole("button", { name: "Info" }).click();
  const caption = page.getByPlaceholder("Add a caption…");
  await expect(caption).toBeVisible();
  return caption;
}

// Written once; re-used for the dedup upload so the bytes are identical.
let fixturePath: string;
// Set when the daemon starts; later tests visit the running app.
let photosUrl: string;

test.beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), "starkeep-e2e-fixtures-"));
  fixturePath = join(dir, "sunset.png");
  await writeFile(fixturePath, solidPng([200, 80, 10], 8));

  // The first test drives the install consent dialog, which only appears for an
  // app that is not installed. Stated as a precondition this suite enforces
  // rather than one it inherits: the app-functionality suite shares this stack
  // and leaves Photos installed, and which file Playwright reaches first is not
  // something either suite should have to know.
  await uninstallAppViaAdmin(adminUrl(), "photos").catch(() => {
    /* not installed, which is the state this suite wants */
  });
});

test("install photos through the admin consent flow", async ({ page }) => {
  await page.goto(adminUrl());
  const card = photosCard(page);
  await expect(card).toBeVisible();

  await card.getByRole("button", { name: /^Install / }).click();

  // The consent dialog must surface the manifest's requested grants before
  // anything is written. (The card lists the grants too, so scope to the
  // modal overlay.)
  const consent = page.locator("div.fixed").filter({ hasText: "Install Photos?" });
  await expect(consent).toBeVisible();

  // Scoped to the grant row rather than to the dialog. Photos requests two
  // grants — images and video — so each badge text appears twice, and asking
  // the dialog for "files: read + write" is ambiguous. Asking the *image*
  // row is also the sharper claim: it says which grant carries which
  // permission, instead of that some grant somewhere does.
  const imageGrant = consent.locator("li").filter({ hasText: "Images" });
  await expect(imageGrant).toBeVisible();
  await expect(imageGrant.getByText("files: read + write")).toBeVisible();
  await expect(imageGrant.getByText("metadata: read + write")).toBeVisible();
  // The type list starts collapsed. Its subtypes appear in the manifest's own
  // order, so this asserts the declared list reached the dialog rather than
  // that some list did.
  await imageGrant.getByRole("button", { name: "17 types" }).click();
  await expect(imageGrant.getByText(/^jpeg, png, gif, webp/)).toBeVisible();

  await page.getByRole("button", { name: "Approve & Install" }).click();
  // `exact`, and that is load-bearing rather than tidy: Playwright's string
  // matching is a case-insensitive substring, so a bare "Installed" also
  // matches the "Not installed" badge that is on the card *before* the install
  // — the assertion passed instantly and the next line raced the install it was
  // meant to wait for. The install route stops the app daemon on its way out
  // (so a restart picks up a rotated HMAC secret), so a start issued into that
  // window is killed milliseconds after it spawns.
  await expect(card.getByText("Installed", { exact: true })).toBeVisible({ timeout: 60_000 });
});

test("start photos from the admin UI and open it on its allocated port", async ({
  page,
}) => {
  await page.goto(adminUrl());
  const card = photosCard(page);

  await card.getByRole("button", { name: /^Start / }).click();
  const badge = card.getByText(/Running :\d+/);
  await expect(badge).toBeVisible({ timeout: 60_000 });

  const port = (await badge.textContent())!.match(/:(\d+)/)![1];
  // localhost, not 127.0.0.1 — see startWebServer in the harness. Both
  // surfaces hand a spec the same origin, so a cookie set under one is
  // readable under the other.
  photosUrl = `http://localhost:${port}`;

  // The admin status badge is a TCP-level probe, and the server binds its port
  // before it can answer HTTP. Wait for a real response before navigating.
  await eventually(
    async () => {
      const res = await fetch(photosUrl, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`photos on ${photosUrl} → ${res.status}`);
    },
    { timeoutMs: 120_000, intervalMs: 1_000 },
  );

  await page.goto(photosUrl);
  await expect(page.getByRole("button", { name: "Add Photo" })).toBeVisible({
    timeout: 120_000,
  });
});

test("a photo uploaded in photos appears in Drive; its caption does not", async ({
  page,
}) => {
  await page.goto(photosUrl);
  await page.locator('input[type="file"]').first().setInputFiles(fixturePath);
  await expect(page.getByAltText("sunset.png").first()).toBeVisible({
    timeout: 60_000,
  });

  // Caption it (app-specific data, saved on blur).
  const caption = await openPhotosViewerCaption(page);
  const saved = page.waitForResponse(
    (r) =>
      r.url().includes("/api/photos/captions/") &&
      r.request().method() === "PUT",
  );
  await caption.fill(CAPTION);
  await caption.blur();
  expect((await saved).ok()).toBe(true);

  // Drive sees the common record, attributed to photos — but not the
  // app-specific caption.
  await page.goto(driveUrl());
  const row = page.getByRole("row").filter({ hasText: "sunset.png" }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText("photos");
  await expect(page.getByText(CAPTION)).toHaveCount(0);
});

test("re-uploading the same photo dedups at the platform layer", async ({
  page,
}) => {
  await page.goto(photosUrl);
  await expect(page.getByAltText("sunset.png").first()).toBeVisible({
    timeout: 60_000,
  });
  const countBefore = await page.getByAltText("sunset.png").count();

  await page.locator('input[type="file"]').first().setInputFiles(fixturePath);
  await expect(page.getByRole("status")).toContainText(
    "is already in your photos",
  );
  expect(await page.getByAltText("sunset.png").count()).toBe(countBefore);
});

/** Stop Photos, and uninstall it through its card and Admin's own dialog. */
async function uninstallPhotos(page: Page): Promise<Locator> {
  await page.goto(adminUrl());
  const card = photosCard(page);
  await cardMenuAction(page, card, "Stop");
  await expect(card.getByRole("button", { name: /^Start / })).toBeVisible({
    timeout: 60_000,
  });

  await cardMenuAction(page, card, "Uninstall");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Uninstall Photos?");
  await dialog.getByRole("button", { name: "Uninstall", exact: true }).click();
  await expect(card.getByRole("button", { name: /^Install / })).toBeVisible({
    timeout: 60_000,
  });
  return card;
}

/** Approve the open install dialog, start Photos, and open its page with the shared photo. */
async function approveAndOpenPhotos(page: Page, card: Locator): Promise<void> {
  await page.getByRole("button", { name: "Approve & Install" }).click();
  await expect(card.getByText("Installed", { exact: true })).toBeVisible({ timeout: 60_000 });

  const { url } = await startAppDaemonViaAdmin(adminUrl(), "photos");
  photosUrl = url;

  await page.goto(photosUrl);
  await expect(page.getByAltText("sunset.png").first()).toBeVisible({
    timeout: 120_000,
  });
}

// The next three tests follow APP-LIFE-139, 141, 142 and 151 in starkeep-core's
// scenarios/app-lifecycle.md.
test("uninstall keeps the app's data, and common records survive in Drive", async ({
  page,
}) => {
  const card = await uninstallPhotos(page);
  await expect(card.getByText("Data kept", { exact: true })).toBeVisible();

  // The shared photo record survives the uninstall.
  await page.goto(driveUrl());
  await expect(
    page.getByRole("row").filter({ hasText: "sunset.png" }).first(),
  ).toBeVisible();
});

test("reinstall re-exposes the shared photos and brings the caption back", async ({
  page,
}) => {
  await page.goto(adminUrl());
  const card = photosCard(page);
  await card.getByRole("button", { name: /^Install / }).click();
  await expect(page.getByText("This install brings back Photos’s kept data")).toBeVisible();
  await approveAndOpenPhotos(page, card);
  await expect(await openPhotosViewerCaption(page)).toHaveValue(CAPTION);

  await page.goto(adminUrl());
  await expect(card.getByText("Installed", { exact: true })).toBeVisible();
  await expect(card.getByText("Data kept", { exact: true })).toBeHidden();
});

test("Delete data removes the caption, and a reinstall shows the shared photos without it", async ({
  page,
}) => {
  const card = await uninstallPhotos(page);
  await cardMenuAction(page, card, "Delete data…");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("photos");
  await dialog.getByRole("button", { name: "Delete data", exact: true }).click();
  await expect(card.getByText("Data kept", { exact: true })).toBeHidden({ timeout: 60_000 });

  await card.getByRole("button", { name: /^Install / }).click();
  await expect(page.getByRole("button", { name: "Approve & Install" })).toBeVisible();
  await expect(page.getByText(/brings back .* kept data/)).toHaveCount(0);
  await approveAndOpenPhotos(page, card);
  // The caption box appears once the photo's details have loaded.
  await expect(await openPhotosViewerCaption(page)).toHaveValue("");
});

test("a corrupted HMAC secret turns into 401s and a visible error state", async ({
  page,
}) => {
  // Corrupt the persisted secret, then restart photos so its per-process
  // credential cache re-reads the file.
  const credsPath = join(adminDataDir(), "app-creds", "photos.json");
  const creds = JSON.parse(await readFile(credsPath, "utf-8")) as {
    hmacSecret: string;
  };
  creds.hmacSecret = "corrupted-secret";
  await writeFile(credsPath, JSON.stringify(creds, null, 2));

  await stopAppDaemonViaAdmin(adminUrl(), "photos");
  const { url } = await startAppDaemonViaAdmin(adminUrl(), "photos");
  photosUrl = url;

  // The app's server-side proxy signs with the bad secret; the LDS refuses.
  await eventually(async () => {
    const res = await fetch(`${photosUrl}/api/local-data/data/records`);
    expect(res.status).toBe(401);
  });

  // And the UI surfaces it rather than rendering an empty-but-healthy grid,
  // which is the failure this test exists to catch.
  //
  // Asserted on what the message is about, not on its words or a status code:
  // the page should name neither the request nor the code (PHOTOS-LIB-019).
  const list = page.waitForResponse((r) => r.url().includes("/api/photos/library"));
  await page.goto(photosUrl);
  expect((await list).status()).toBe(401);
  const banner = page.getByRole("alert").filter({ hasText: /library/i });
  await expect(banner).toBeVisible({ timeout: 60_000 });
});
