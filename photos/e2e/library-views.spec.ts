/**
 * Another member's photos in a real browser: in a place of their own, and in
 * the own timeline. A stand-in answers for the cloud (`stand-in-cloud.ts`).
 *
 * `__tests__/library-views-in-the-cloud.test.tsx` checks the same page over
 * Photos' real routes. These tests add what only a browser has: the scroll
 * position, the size of each control, and the order in which slow answers land.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { fillLibraries, startStandInCloud, VIEW_ID, type StandInCloud } from "./stand-in-cloud";

const OWNER = "sam@example.com";
const CANNOT = `Photos of ${OWNER} could not load`;

let cloud: StandInCloud;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  cloud = await startStandInCloud();
});
test.afterAll(() => cloud.close());

test.beforeEach(() => {
  cloud.reset();
  fillLibraries(cloud);
});

const day = (n: number, hour = 12) => new Date(Date.UTC(2026, 11, 20, hour) - n * 86_400_000).toISOString();
const tiles = (page: Page) => page.getByTestId("photo-tile");
const tile = (page: Page, name: string) => tiles(page).filter({ has: page.locator(`img[alt="${name}.jpg"]`) });
const setting = (page: Page) => page.getByRole("combobox", { name: "Other people's photos" });
const viewer = (page: Page) => page.getByTestId("photo-viewer");

/** Open Photos with the choice already made. */
async function openWith(page: Page, othersPhotos: "separate" | "timeline", path = ""): Promise<void> {
  await page.addInitScript((choice) => {
    localStorage.setItem("starkeep:photos:listLayout", JSON.stringify({ othersPhotos: choice, rowHeight: 200 }));
  }, othersPhotos);
  await page.goto(cloud.url + path);
}

/** The ids of the grid's tiles, in order. */
const ids = (page: Page) => tiles(page).evaluateAll((all) => all.map((el) => el.getAttribute("data-record-id")));

/** Scroll down until the grid grows no more, and answer its ids after each step. */
async function scrollToOldest(page: Page): Promise<Array<Array<string | null>>> {
  const steps = [await ids(page)];
  for (let quiet = 0; quiet < 4; ) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(150);
    const now = await ids(page);
    quiet = now.length === steps.at(-1)!.length ? quiet + 1 : 0;
    steps.push(now);
  }
  return steps;
}

/** The whole timeline: every photo by the time it was taken, and a file of both libraries once. */
function everyPhoto(): string[] {
  const seen = new Set<string>();
  const all = [...cloud.own.inOrder(), ...cloud.theirs.inOrder()].sort((a, b) =>
    a.capturedAt === b.capturedAt
      ? a.arrivedAt < b.arrivedAt ? 1 : -1
      : (a.capturedAt ?? "") < (b.capturedAt ?? "") ? 1 : -1,
  );
  return all.map((p) => p.id).filter((id) => !seen.has(id) && seen.add(id));
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const [content, window] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  expect(content).toBeLessThanOrEqual(window!);
}

async function expectInside(page: Page, control: Locator): Promise<void> {
  const box = (await control.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test.describe("the place of its own", () => {
  test("keeps the other photos out of the own library, and opens them behind the address (PHOTOS-SHARE-107)", async ({ page }) => {
    await page.goto(cloud.url);
    await expect(tile(page, "Lake 1")).toBeVisible();
    await expect(tile(page, "Garden 1")).toHaveCount(0);
    await expect(page.getByTestId("owner-mark")).toHaveCount(0);
    expect(cloud.requests.filter((r) => r.includes(VIEW_ID))).toEqual([]);

    await page.getByRole("button", { name: OWNER }).click();
    await expect(page.getByRole("heading", { name: OWNER })).toBeVisible();
    await expect(tile(page, "Garden 1")).toBeVisible();
    await expect(tile(page, "Lake 1")).toHaveCount(0);
    await tile(page, "Garden 1").hover();
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    const steps = await scrollToOldest(page);
    expect(steps.at(-1)).toEqual(cloud.theirs.inOrder().map((p) => p.id));

    await page.getByRole("button", { name: "← Your photos" }).click();
    await expect(tile(page, "Lake 1")).toBeVisible();
    await expect(tile(page, "Garden 1")).toHaveCount(0);
  });

  test("shows a photo with its caption and without a control that changes it (PHOTOS-SHARE-109, PHOTOS-SHARE-111)", async ({ page }) => {
    await page.goto(`${cloud.url}?view=${VIEW_ID}`);
    await tile(page, "Garden 1").click();
    await expect(viewer(page).getByText("The roses still bloom").first()).toBeVisible();
    await expect(viewer(page).getByRole("button")).toHaveText(["Info", "×", "×"]);
    await expect(viewer(page).locator("textarea, input")).toHaveCount(0);
    await page.goBack();
    await expect(viewer(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: OWNER })).toBeVisible();
  });
});

test.describe("the own timeline", () => {
  test("takes the other photos in by the setting, marks them, and keeps the choice (PHOTOS-SHARE-112)", async ({ page }) => {
    await page.goto(cloud.url);
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(setting(page)).toHaveValue("separate");
    await setting(page).selectOption({ label: "In my timeline" });
    await expect(tile(page, "Garden 1").getByRole("img", { name: `Photo of ${OWNER}` })).toHaveText("s");
    await expect(tile(page, "Lake 1").getByTestId("owner-mark")).toHaveCount(0);

    await page.reload();
    await expect(tile(page, "Garden 1")).toHaveCount(1);
    await expect(tile(page, "Lake 1")).toHaveCount(1);
    await tile(page, "Garden 1").click();
    await expect(viewer(page).getByText(OWNER)).toBeVisible();
    await expect(viewer(page).getByRole("button")).toHaveText(["Info", "×", "×"]);
  });

  test("holds every photo once and in order, and none appears above one that the member passed (PHOTOS-SHARE-113)", async ({ page }) => {
    cloud.own.pageSize = 30;
    cloud.theirs.pageSize = 25;
    await openWith(page, "timeline");
    await expect(page.getByTestId("owner-mark").first()).toBeAttached();
    await expect.poll(() => cloud.requests.filter((r) => r.endsWith("/library")).length).toBeGreaterThan(1);
    await page.waitForTimeout(500);
    const steps = await scrollToOldest(page);
    const all = everyPhoto();
    for (const step of steps) expect(step).toEqual(all.slice(0, step.length));
    expect(steps.at(-1)).toHaveLength(all.length);
  });

  test("keeps the picture on the screen in its place when the other photos arrive (PHOTOS-SHARE-122)", async ({ page }) => {
    let newest = "";
    for (let i = 0; i < 12; i++) newest = cloud.theirs.add({ name: `Party ${i + 1}`, capturedAt: day(0, i), arrivedAt: day(0, i) });
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      cloud.theirs.delay = 1_500;
      await openWith(page, "timeline");
      await expect(tile(page, "Lake 1")).toBeVisible();
      const top = async (name: string) => (await tile(page, name).boundingBox())!.y;
      const before = await top("Lake 1");
      const newestTile = page.locator(`[data-record-id="${newest}"]`);
      await expect(newestTile).toBeAttached();
      expect(Math.abs((await top("Lake 1")) - before)).toBeLessThanOrEqual(1);
      // The newer photos stand above it, and the page scrolls up to them.
      expect((await newestTile.boundingBox())!.y).toBeLessThan(before - 100);
      await page.waitForTimeout(500);
      await expect(page.getByRole("button", { name: "Settings" })).toBeInViewport();
      await page.mouse.move(200, 400);
      await page.mouse.wheel(0, -5_000);
      await expect(newestTile).toBeInViewport();
    }
  });

  test("goes on with the own photos while the other library stays silent, and joins later (PHOTOS-SHARE-116)", async ({ page }) => {
    cloud.own.pageSize = 30;
    // The other library's first pages end far above the place of the member.
    cloud.theirs.pageSize = 10;
    cloud.theirs.mood = "silent";
    await openWith(page, "timeline");
    await expect(tile(page, "Lake 1")).toBeVisible();
    const steps = await scrollToOldest(page);
    expect(steps.at(-1)).toEqual(cloud.own.inOrder().map((p) => p.id));
    await expect(page.getByText(CANNOT)).toBeVisible({ timeout: 15_000 });

    // The member looks at a photo in the middle when the library answers again.
    await tile(page, "Lake 40").scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const [kept, before] = await tiles(page).evaluateAll((all) => {
      const first = all.find((el) => el.getBoundingClientRect().top >= 0)!;
      return [first.getAttribute("data-record-id")!, first.getBoundingClientRect().top] as const;
    });
    cloud.theirs.mood = "answers";
    cloud.release();
    await expect(page.getByTestId("owner-mark").first()).toBeAttached({ timeout: 40_000 });
    const after = await page.locator(`[data-testid="photo-tile"][data-record-id="${kept}"]`).boundingBox();
    expect(Math.abs(after!.y - before)).toBeLessThanOrEqual(1);
    await expect(page.getByText(CANNOT)).toHaveCount(0);
    expect((await scrollToOldest(page)).at(-1)).toEqual(everyPhoto());
  });

  test("shows a photo of both libraries once, with the own caption and controls (PHOTOS-SHARE-114)", async ({ page }) => {
    await openWith(page, "timeline");
    await expect(tile(page, "Garden 1")).toBeAttached();
    await expect(tile(page, "Picnic 1")).toHaveCount(1);
    await expect(tile(page, "Picnic 1").getByTestId("owner-mark")).toHaveCount(0);
    await tile(page, "Picnic 1").click();
    await expect(viewer(page).getByText("Our picnic").first()).toBeVisible();
    await expect(viewer(page).getByText("A windy picnic")).toHaveCount(0);
    await expect(viewer(page).getByRole("button", { name: "Delete" })).toBeVisible();
    await viewer(page).getByRole("button", { name: "Info" }).click();
    await expect(viewer(page).locator("textarea")).toHaveValue("Our picnic");
  });

  test("leaves the other photos out of a selection over a range (PHOTOS-SHARE-115)", async ({ page }) => {
    await openWith(page, "timeline");
    await expect(tile(page, "Garden 1")).toBeAttached();
    await tile(page, "Lake 1").hover();
    await tile(page, "Lake 1").getByRole("checkbox").click();
    await tile(page, "Lake 3").click({ modifiers: ["Shift"], position: { x: 60, y: 60 } });
    await expect(page.getByText("3 selected")).toBeVisible();
    const selected = await page.locator("[data-selected]").evaluateAll((all) => all.map((el) => el.getAttribute("data-record-id")));
    expect(selected).toEqual(cloud.own.inOrder().slice(0, 3).map((p) => p.id));
    const between = tile(page, "Garden 3");
    await between.hover();
    await expect(between.getByRole("checkbox")).toHaveCount(0);
  });

  test("lets the other photos go, and says so, when the view ends (PHOTOS-SHARE-124)", async ({ page }) => {
    await page.clock.install({ time: new Date(day(0)) });
    await openWith(page, "timeline");
    await expect(tile(page, "Garden 1")).toBeAttached();
    cloud.viewOf = null;
    await page.clock.runFor(31_000);
    await expect(page.getByText(`Your view of ${OWNER} has ended.`)).toBeVisible();
    await expect(page.getByTestId("owner-mark")).toHaveCount(0);
    await expect(tile(page, "Garden 1")).toHaveCount(0);
    await expect(tile(page, "Lake 1")).toHaveCount(1);
  });

  test("shows a message about the other library at the top of the page (PHOTOS-SHARE-116, PHOTOS-SHARE-124)", async ({ page }) => {
    /** Whether the message itself is what stands at its place, and no header over it. */
    const inSight = (text: string) =>
      page.getByText(text).evaluate((el) => {
        const { left, top, height } = el.getBoundingClientRect();
        return document.elementFromPoint(left + 30, top + height / 2) === el;
      });
    cloud.theirs.mood = "fails";
    await openWith(page, "timeline");
    await expect(page.getByText(CANNOT)).toBeAttached({ timeout: 30_000 });
    expect(await inSight(CANNOT)).toBe(true);

    cloud.theirs.mood = "answers";
    await page.clock.install({ time: new Date(day(0)) });
    await page.reload();
    await expect(tile(page, "Garden 1")).toBeAttached();
    await page.evaluate(() => window.scrollTo(0, 0));
    cloud.viewOf = null;
    await page.clock.runFor(31_000);
    const ended = `Your view of ${OWNER} has ended.`;
    await expect(page.getByText(ended)).toBeAttached();
    expect(await inSight(ended)).toBe(true);
  });

  test("goes on with the next own photo when the view ends among the other photos (PHOTOS-SHARE-127)", async ({ page }) => {
    // 120 photos of one day fill more than a screen between two own photos.
    const run = Array.from({ length: 120 }, (_, i) =>
      cloud.theirs.add({ name: `Fair ${i + 1}`, capturedAt: new Date(Date.parse(day(9, 0)) + i * 60_000).toISOString(), arrivedAt: day(1) }),
    );
    const older = cloud.own.inOrder().find((p) => p.capturedAt! < day(9, 0))!.id;
    await page.clock.install({ time: new Date(day(0)) });
    await openWith(page, "timeline");
    await expect(page.getByTestId("owner-mark").first()).toBeAttached();
    await page.locator(`[data-record-id="${run[60]}"]`).scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const onScreen = () =>
      tiles(page).evaluateAll((all) =>
        all.filter((el) => el.getBoundingClientRect().bottom > 0 && el.getBoundingClientRect().top < innerHeight).map((el) => el.getAttribute("data-record-id")),
      );
    expect((await onScreen()).filter((id) => !run.includes(id!))).toEqual([]);

    cloud.viewOf = null;
    await page.clock.runFor(31_000);
    await expect(page.getByTestId("owner-mark")).toHaveCount(0);
    expect(await onScreen()).toContain(older);
  });
});

test("the start asks for at most three things at once, and never writes for another member", async ({ page }) => {
  for (const choice of ["separate", "timeline"] as const) {
    cloud.reset();
    fillLibraries(cloud);
    cloud.own.delay = cloud.theirs.delay = 200;
    await openWith(page, choice);
    await expect(tile(page, choice === "timeline" ? "Garden 1" : "Lake 1")).toBeAttached();
    await page.waitForTimeout(2_000);
    expect(cloud.mostAtOnce, choice).toBeLessThanOrEqual(3);
    const theirs = cloud.requests.filter((r) => r.includes(VIEW_ID));
    expect(theirs.length > 0).toBe(choice === "timeline");
    expect(theirs.filter((r) => !/^GET |\/(renditions|changes)$/.test(r))).toEqual([]);
    expect(cloud.requests.filter((r) => /^(PUT|PATCH|DELETE)/.test(r))).toEqual([]);
  }
});

test("everything fits a phone's width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openWith(page, "timeline");
  await expect(tile(page, "Garden 1")).toBeAttached();
  await expectNoSidewaysScroll(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await expectInside(page, setting(page));
  await expectNoSidewaysScroll(page);
  await page.keyboard.press("Escape");

  const mark = tile(page, "Garden 1").getByTestId("owner-mark");
  const [markBox, tileBox] = [(await mark.boundingBox())!, (await tile(page, "Garden 1").boundingBox())!];
  expect(markBox.x + markBox.width).toBeLessThanOrEqual(tileBox.x + tileBox.width);
  expect(markBox.y + markBox.height).toBeLessThanOrEqual(tileBox.y + tileBox.height);

  await tile(page, "Garden 1").click();
  await expectInside(page, viewer(page).getByText(OWNER));
  await expectInside(page, viewer(page).getByRole("button", { name: "Close" }));
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Albums" }).click();
  await expect(page.getByRole("region", { name: `Albums of ${OWNER}` }).getByRole("button", { name: "Open album Garden" })).toBeVisible();
  await expectNoSidewaysScroll(page);
});
