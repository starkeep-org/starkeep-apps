/** People at real browsers without a window, for the two walks. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromCore } from "./core";
import { addSamples } from "./samples";
import { startServers } from "./servers";

const kind = process.argv[2] ?? "chromium";
/** The checkout types Playwright. This project does not. */
const browserType = (await fromCore("packages/app-client/node_modules/playwright/index.mjs"))[kind];
const windowOf = { headless: true, viewport: { width: 1280, height: 800 } };
const profiles = mkdtempSync(join(tmpdir(), "todo-walk-"));
const contexts: any[] = [];
/** A browser of its own on a profile, because WebKit keeps no copy in a window without one. */
async function newBrowser() {
  const context = await browserType.launchPersistentContext(join(profiles, String(contexts.length)), windowOf);
  contexts.push(context);
  return context.pages()[0] ?? context.newPage();
}
export const servers = await startServers(Number(process.env["TODO_TRY_PORT"] ?? 4690), addSamples);
const pictures = process.env["TODO_WALK_PICTURES"];
export const [SAM, KIM, ALEX, ROBIN] = [0, 1, 2, 3] as const;

export const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
let steps = 0;
export const step = (text: string) => console.log(`${++steps}. ${text}`);
// WebKit without a window takes no click of a mouse.
export const press = (target: any) => target.evaluate((element: HTMLElement) => element.click());

export async function open(person: number, { keepsCopy = true } = {}) {
  const page = await newBrowser();
  if (!keepsCopy) await page.context().addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
  page.on("pageerror", (err: Error) => {
    console.error("The page failed:", err);
    process.exitCode = 1;
  });
  // WebKit keeps the copy outside the profile, so the one of an earlier walk would still show.
  await page.goto(new URL("icon.png", servers.urlOf(person)).href);
  await page.evaluate(async () => {
    const files = await navigator.storage.getDirectory();
    for await (const name of (files as any).keys()) await files.removeEntry(name, { recursive: true });
  });
  await page.goto(servers.urlOf(person));
  const side = page.getByLabel("Task", { exact: true });
  const add = async (label: string, text: string, root = page) => {
    await root.getByLabel(label, { exact: true }).fill(text);
    await press(root.locator("form", { has: page.getByLabel(label, { exact: true }) }).getByRole("button"));
  };
  const row = (title: string) => page.locator("main li", { has: page.locator(".text > bdi", { hasText: title }) });
  const message = (text: string) => page.locator(".problem", { hasText: text });
  return {
    page, side, add, row, message,
    show: (name: string) => press(page.locator("nav button.team", { hasText: name }).first()),
    openTask: (title: string) => press(row(title).locator("button.title")),
    close: (text: string) => press(message(text).getByRole("button", { name: "Close" })),
    toggle: (title: string) => press(row(title).getByRole("checkbox")),
    picture: async (name: string) => void (pictures && (await page.screenshot({ path: `${pictures}/${name}-${kind}.png` }))),
    /** The person comes back to the window. */
    async comeBack() {
      await wait(1_100);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    },
    async connect() {
      servers.setConnection(person, true);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
    },
    /** Makes a change and waits until the cloud has it, however slow this computer is. */
    async sends(run: () => Promise<unknown>) {
      servers.takeRequests(person);
      await run();
      while (!servers.takeRequests(person).includes("POST /sync/exchange")) await wait(100);
      await wait(500);
    },
    /** The requests of the page from now until it rests. */
    async requestsOf(run: () => Promise<unknown>): Promise<string[]> {
      await wait(3_000);
      servers.takeRequests(person);
      await run();
      await wait(4_500);
      return servers.takeRequests(person);
    },
  };
}

export async function finish(): Promise<never> {
  for (const context of contexts) await context.close();
  rmSync(profiles, { recursive: true, force: true });
  servers.close();
  console.log(`The walk passed in ${kind}.`);
  process.exit();
}
