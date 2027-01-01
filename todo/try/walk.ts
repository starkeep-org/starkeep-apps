/**
 * Walks through Todo as two people in real browsers without a window, one of them without a
 * connection for a while, and counts the requests. Run `pnpm walk firefox` for another
 * browser than Chromium.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cloud, PEOPLE } from "./people";
import { addSamples } from "./samples";
import { startServers } from "./servers";

const kind = process.argv[2] ?? "chromium";
const playwright = new URL("../../../starkeep-core-todo-offline/packages/app-client/node_modules/playwright/index.mjs", import.meta.url);
/** The checkout types Playwright. This project does not. */
const browserType = ((await import(fileURLToPath(playwright))) as any)[kind];
const windowOf = { headless: true, viewport: { width: 1280, height: 800 } };
const profiles = mkdtempSync(join(tmpdir(), "todo-walk-"));
const contexts: any[] = [];
/** A browser of its own on a profile, because WebKit keeps no copy in a window without one. */
async function newBrowser() {
  const context = await browserType.launchPersistentContext(join(profiles, String(contexts.length)), windowOf);
  contexts.push(context);
  return context.pages()[0] ?? context.newPage();
}
const servers = await startServers(Number(process.env["TODO_TRY_PORT"] ?? 4690), addSamples);
const pictures = process.env["TODO_WALK_PICTURES"];
const [SAM, KIM, , ROBIN] = [0, 1, 2, 3];

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
let steps = 0;
const step = (text: string) => console.log(`${++steps}. ${text}`);
// WebKit without a window takes no click of a mouse.
const press = (target: any) => target.evaluate((element: HTMLElement) => element.click());

async function open(person: number, { keepsCopy = true } = {}) {
  const page = await newBrowser();
  if (!keepsCopy) await page.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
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
const SYNC = "POST /sync/exchange";
const ACCESS_CHECK = "GET /api/session";

const sam = await open(SAM);
await sam.show("Family");
await sam.row("Book the train").waitFor();
const kim = await open(KIM);
await kim.show("Family");
await kim.row("Book the train").getByText("FAM-1", { exact: true }).waitFor();
await sam.picture("1-daily");
step("Two people see one team");

for (const [person, title] of [[sam, "Look for a boat tour"], [kim, "Reserve a hotel"]] as const) {
  assert.deepEqual(await person.requestsOf(() => person.page.reload()), [ACCESS_CHECK, SYNC]);
  await person.row("Book the train").waitFor();
  assert.deepEqual(await person.requestsOf(person.comeBack), [SYNC]);
  assert.deepEqual(await person.requestsOf(() => person.toggle(title)), [SYNC]);
  await person.openTask("Book the train");
  assert.deepEqual(await person.requestsOf(() => person.add("New comment", "All set", person.side)), [SYNC]);
}
assert.deepEqual(await sam.requestsOf(() => sam.add("New task", "Count the requests")), [SYNC]);
step("An opening costs one access check and one sync, and a return, a change and a new task cost one sync");

servers.setConnection(SAM, false);
await sam.page.reload();
await sam.row("Book the train").waitFor();
await sam.add("New task", "Book hotel");
await sam.row("Book hotel").getByText(/^[0-9a-f]{6}$/).waitFor();
await sam.openTask("Book hotel");
await sam.side.getByLabel("Notes").fill("Close to the harbor, with breakfast");
await sam.add("New comment", "Two nights", sam.side);
await sam.side.getByText("Two nights").waitFor();
await sam.side.getByLabel("Status").selectOption({ label: "In Progress" });
await sam.side.getByLabel("Find a related task").fill("train");
await press(sam.side.locator(".picker li button").first());
await sam.side.getByRole("button", { name: "Remove Book the train" }).waitFor();
await sam.add("New project", "Museums");
await sam.page.getByRole("heading", { name: "Museums Family" }).waitFor();
await sam.show("Family");
await sam.toggle("Buy museum tickets");
await sam.openTask("Pack the camera");
await press(sam.side.getByRole("button", { name: "Delete", exact: true }));
await sam.row("Pack the camera").waitFor({ state: "detached" });
await sam.page.getByLabel("Search").fill("breakfast");
await sam.row("Book hotel").waitFor();
await sam.page.getByLabel("Search").fill("");
await sam.page.locator(".waiting.wide", { hasText: /^\d changes waiting\.( Go online soon to keep them\.)?$/ }).waitFor();
await sam.page.reload();
await sam.row("Book hotel").waitFor();
await sam.openTask("Book hotel");
await sam.side.getByText("Two nights").waitFor();
assert.equal(await sam.side.getByLabel("Notes").inputValue(), "Close to the harbor, with breakfast");
await sam.picture("2-offline");
step("The daily work and a reload without a connection");

await sam.add("New team", "Band");
await sam.message("You need a connection to create a team.").waitFor();
await sam.page.getByRole("heading", { name: "Family" }).waitFor();
await press(sam.page.getByRole("button", { name: "Sign out" }));
await sam.message("You need a connection to sign out.").waitFor();
await sam.openTask("Pack the bags");
await sam.side.getByText("You need a connection to open files.").waitFor();
await sam.side.locator("input[type=file]").setInputFiles({ name: "map.md", mimeType: "text/markdown", buffer: Buffer.from("# Map") });
await sam.message("You need a connection to add a file.").waitFor();
await sam.picture("3-needs-connection");
await sam.close("You need a connection");
step("What needs a connection says so");

await kim.openTask("Buy museum tickets");
await press(kim.side.getByRole("button", { name: "Delete", exact: true }));
await wait(3_000);
await sam.connect();
await sam.message("'Buy museum tickets' was deleted. Your change was not kept.").waitFor();
await sam.row("Book hotel").getByText(/^FAM-\d+$/).waitFor();
await sam.page.locator(".waiting").first().waitFor({ state: "detached" });
await sam.picture("4-refused");
await sam.close("was deleted");
await sam.message("was deleted").waitFor({ state: "detached" });
await sam.page.reload();
await sam.row("Book hotel").waitFor();
assert.equal(await sam.page.locator(".problem").count(), 0);
await kim.comeBack();
await kim.openTask("Book hotel");
await kim.side.getByText("Two nights").waitFor();
await kim.side.getByRole("button", { name: "Remove Book the train" }).waitFor();
assert.equal(await kim.row("Pack the camera").count(), 0);
await kim.page.locator("nav button.team", { hasText: "Museums" }).waitFor();
step("The changes arrive, and a change of a deleted task is told");

await sam.openTask("Pack the bags");
await sam.side.locator("input[type=file]").setInputFiles({ name: "map.md", mimeType: "text/markdown", buffer: Buffer.from("# Map") });
await sam.side.getByText("map.md").waitFor();
await press(sam.side.locator("button.file", { hasText: "map.md" }));
await sam.page.getByRole("dialog").getByRole("heading", { name: "Map" }).waitFor();
await press(sam.page.getByRole("dialog").getByRole("button", { name: "Close" }));
await press(sam.side.getByRole("button", { name: "Remove map.md" }));
await sam.side.locator("button.file", { hasText: "map.md" }).waitFor({ state: "detached" });
step("A file comes, opens and goes");

await sam.add("New team", "Band");
await sam.page.getByRole("heading", { name: "Band" }).waitFor();
await sam.add("New task", "Tune the piano");
await sam.row("Tune the piano").getByText(/^BAN-1$/).waitFor();
await wait(3_000);
await sam.page.getByRole("heading", { name: "Band" }).waitFor();
await press(sam.page.getByRole("button", { name: /^People/ }));
await sam.page.getByLabel("Add a person").selectOption({ label: "Kim" });
await sam.page.getByLabel("Access of Kim").waitFor();
await wait(3_000);
assert.equal(await sam.page.getByLabel("Access of Kim").inputValue(), "write");
await kim.comeBack();
await kim.show("Band");
await kim.row("Tune the piano").waitFor();
step("A new team and its people");

await kim.show("Family");
await sam.show("Family");
servers.setConnection(SAM, false);
await sam.openTask("Book hotel");
await sam.side.getByLabel("Title").fill("Book a small hotel");
await sam.row("Book a small hotel").waitFor();
await press(kim.page.getByRole("button", { name: /^People/ }));
await kim.page.getByLabel("Access of Sam").selectOption("read");
await wait(1_500);
await sam.connect();
await sam.message("'Book a small hotel' was not saved. You can only read this team.").or(sam.message("'Book hotel' was not saved. You can only read this team.")).waitFor();
await sam.page.getByText("Read only").waitFor();
await sam.row("Book hotel").waitFor();
await sam.picture("5-read-only");
await sam.close("You can only read");
step("A change of a person who can only read by now is told");

await kim.page.getByLabel("Access of Sam").selectOption("write");
await wait(1_500);
await sam.comeBack();
await sam.page.getByText("Read only").waitFor({ state: "detached" });
servers.setConnection(SAM, false);
await sam.add("New task", "Nobody will see this");
await sam.row("Nobody will see this").waitFor();
await press(kim.page.getByRole("button", { name: "Remove Sam" }));
await wait(1_500);
await sam.connect();
await sam.page.locator("nav button.team", { hasText: "Family" }).waitFor({ state: "detached" });
await sam.page.getByRole("heading", { name: "Band" }).waitFor();
assert.equal(await sam.page.locator(".problem").count(), 0);
await sam.page.reload();
await sam.row("Tune the piano").waitFor();
assert.ok(!(await sam.page.content()).includes("Family"));
step("A lost team leaves the browser with its waiting changes");

servers.setConnection(SAM, false);
await sam.add("New task", "Write a song");
await sam.row("Write a song").waitFor();
await wait(3_000);
servers.endSession(SAM);
await sam.connect();
await sam.page.waitForURL("**/sign-in");
assert.ok(!(await sam.page.content()).includes("piano"));
await press(sam.page.getByRole("button", { name: "Sign in" }));
await sam.show("Band");
await sam.row("Write a song").getByText(/^BAN-2$/).waitFor();
await kim.comeBack();
await kim.show("Band");
await kim.row("Write a song").waitFor();
step("An ended session leads to the sign-in, and the waiting change arrives after it");

await press(sam.page.getByRole("button", { name: "Sign out" }));
await sam.page.waitForURL("**/sign-in");
const robin = await open(ROBIN);
await robin.page.getByRole("heading", { name: "My tasks" }).waitFor();
await robin.add("New task", "First");
await robin.row("First").getByText(/^MT-1$/).waitFor();
await robin.page.setViewportSize({ width: 390, height: 780 });
servers.setConnection(ROBIN, false);
await robin.add("New task", "On the way");
await robin.page.locator(".waiting.narrow", { hasText: "1 change waiting." }).waitFor();
await robin.picture("6-phone");
step("A sign-out, and a new person with the first team on a narrow window");

const online = await open(KIM, { keepsCopy: false });
await online.show("Band");
await online.add("New task", "Book a hall");
await online.row("Book a hall").getByText(/^BAN-\d+$/).waitFor();
await online.openTask("Book a hall");
await online.add("New comment", "For fifty people", online.side);
await online.side.getByText("For fifty people").waitFor();
await online.toggle("Tune the piano");
await online.page.reload();
await online.openTask("Book a hall");
await online.side.getByText("For fifty people").waitFor();
assert.equal(await online.page.locator(".problem, .waiting").count(), 0);
step("A browser that keeps no copy works with a connection");

await kim.show("Band");
await cloud.takeAppFrom(PEOPLE[KIM]!.id);
for (const person of [kim, online]) {
  await person.comeBack();
  await person.page.getByText("You can no longer use Todo").waitFor();
  assert.ok(!(await person.page.content()).includes("piano"));
}
step("A person who lost the app sees nothing any more");

for (const context of contexts) await context.close();
rmSync(profiles, { recursive: true, force: true });
servers.close();
console.log(`The walk passed in ${kind}.`);
process.exit();
