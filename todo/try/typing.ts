/**
 * Two people who type and use the keyboard: what a person typed stays or is told, and the focus
 * keeps its place. Run `pnpm walk:typing firefox` for another browser than Chromium.
 */
import assert from "node:assert/strict";
import { ALEX, finish, KIM, open, press, ROBIN, SAM, servers, step, wait } from "./browsers";
import { apiOf, idOf } from "./people";

// First, because WebKit shares the copies of all its windows, and each opening here starts without one.
const online = await open(KIM, { keepsCopy: false });
const kim = await open(KIM);
await kim.show("Family");
await kim.openTask("Book the train");
await kim.side.getByLabel("New comment", { exact: true }).fill("Not added yet");
await kim.openTask("Pack the bags");
assert.equal(await kim.side.getByLabel("New comment", { exact: true }).inputValue(), "");
await kim.openTask("Book the train");
assert.equal(await kim.side.getByLabel("New comment", { exact: true }).inputValue(), "Not added yet");
const questions: string[] = [];
const stay = (dialog: any) => void (questions.push(dialog.type()), dialog.dismiss());
kim.page.on("dialog", stay);
await kim.page.evaluate(() => void setTimeout(() => location.reload()));
await wait(1_000);
assert.deepEqual(questions, ["beforeunload"]);
assert.equal(await kim.side.getByLabel("New comment", { exact: true }).inputValue(), "Not added yet");
await kim.side.getByLabel("New comment", { exact: true }).fill("");
// A change that the browser does not hold yet asks too, and a saved one does not.
await kim.page.evaluate(() => {
  const field = document.querySelector<HTMLInputElement>("aside input[aria-label=Title]")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Book the night train");
  field.dispatchEvent(new Event("input", { bubbles: true }));
  location.reload();
});
await wait(1_000);
assert.equal(questions.length, 2);
kim.page.off("dialog", stay);
await kim.page.reload();
await kim.row("Book the night train").waitFor();
await kim.openTask("Book the night train");
await kim.side.getByLabel("Title").fill("Book the early train");
await press(kim.page.getByRole("button", { name: "Sign out" }));
await kim.page.waitForURL("**/sign-in");
await press(kim.page.getByRole("button", { name: "Sign in" }));
await kim.show("Family");
await kim.row("Book the early train").waitFor();
step("A text that nobody added, and one from just before a reload or a sign-out, stay");

let sendFile = () => {};
const held = new Promise<void>((done) => (sendFile = done));
await kim.page.route("**/storage/**", async (route: any) => {
  if (route.request().method() === "PUT") await held;
  await route.continue();
});
await kim.openTask("Pack the bags");
await kim.side.locator("input[type=file]").setInputFiles({ name: "slow.md", mimeType: "text/markdown", buffer: Buffer.from("# Slow") });
await kim.side.getByText("Uploading…").waitFor();
await kim.add("New task", "Added during an upload");
await wait(3_500);
await online.show("Family");
await online.comeBack();
await online.row("Added during an upload").waitFor();
sendFile();
await kim.side.locator("button.file", { hasText: "slow.md" }).waitFor();
await kim.openTask("Added during an upload");
await kim.side.getByLabel("New comment", { exact: true }).fill("Almost ready");
await online.openTask("Added during an upload");
await press(online.side.getByRole("button", { name: "Delete", exact: true }));
await wait(2_000);
await kim.comeBack();
await kim.message("'Added during an upload' was deleted. Your text was not kept.").waitFor();
await kim.close("was deleted");
step("An upload holds up no other change, and a text for a deleted task is told");

const focused = () => kim.page.evaluate(() => {
  const active = document.activeElement as HTMLElement;
  return active.getAttribute("aria-label") ?? active.querySelector(".text > bdi")?.textContent ?? active.textContent;
});
const keyOn = async (target: any, key = "Enter") => {
  await target.focus();
  await kim.page.keyboard.press(key);
  await wait(400);
};
await keyOn(kim.row("Look for a boat tour").locator("button.title"));
assert.equal(await focused(), "Task");
// The task opens in view, however far down the list it stands.
await kim.page.setViewportSize({ width: 1280, height: 300 });
await kim.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await kim.openTask("Reserve a hotel");
const top = await kim.side.getByLabel("Title", { exact: true }).evaluate((field: HTMLElement) => field.getBoundingClientRect().top);
assert.ok(top >= 0 && top < 300, `the title stands at ${top}`);
await kim.page.setViewportSize({ width: 1280, height: 800 });
await keyOn(kim.row("Look for a boat tour").locator("button.title"));
await keyOn(kim.side.getByRole("button", { name: "Close" }));
assert.equal(await focused(), "Look for a boat tour");
const titles: string[] = await kim.page.locator("main li .text > bdi").allInnerTexts();
await keyOn(kim.row(titles[0]!).locator("button.title"));
await keyOn(kim.side.getByRole("button", { name: "Delete", exact: true }));
assert.equal(await focused(), titles[1]);
await keyOn(kim.row("Pack the bags").getByRole("checkbox"), "Space");
assert.equal(await focused(), "Pack the camera: done");
await kim.page.getByLabel("New task", { exact: true }).fill("By keyboard");
await keyOn(kim.page.getByLabel("New task", { exact: true }));
assert.equal(await focused(), "New task");
await keyOn(kim.row("By keyboard").locator("button.title"));
await kim.side.getByLabel("New comment", { exact: true }).fill("First");
await keyOn(kim.side.getByRole("button", { name: "Add new comment" }));
await keyOn(kim.side.getByRole("button", { name: /^Delete comment of Kim, / }));
assert.equal(await focused(), "New comment");
await keyOn(kim.side.getByRole("button", { name: "Close" }));
await keyOn(kim.page.getByRole("button", { name: /^People/ }));
await keyOn(kim.page.getByRole("button", { name: "Delete team" }));
assert.equal(await focused(), "Cancel");
await keyOn(kim.page.getByRole("button", { name: "Cancel" }));
assert.equal(await focused(), "Delete team");
await keyOn(kim.page.getByRole("button", { name: "Remove Alex" }));
assert.notEqual(await kim.page.evaluate(() => document.activeElement?.tagName), "BODY");
await kim.page.getByLabel("Search").fill("keyboard");
await kim.page.getByRole("status").getByText("1 task found").waitFor({ state: "attached" });
await kim.page.getByLabel("Search").fill("");
await kim.page.setViewportSize({ width: 390, height: 780 });
await keyOn(kim.page.getByRole("button", { name: "Teams" }));
assert.equal(await focused(), "Family");
await keyOn(kim.page.locator('nav [aria-current="true"]'));
assert.equal(await focused(), "Teams");
await keyOn(kim.row("By keyboard").locator("button.title"));
assert.equal(await focused(), "Task");
await keyOn(kim.side.getByRole("button", { name: "Close" }));
assert.equal(await focused(), "By keyboard");
await kim.page.setViewportSize({ width: 1280, height: 800 });
step("The focus keeps its place, and a search says how many tasks it found");

await press(kim.page.getByRole("button", { name: /^Done/ }));
await kim.openTask("Pack the bags");
await kim.add("New comment", "With everything", kim.side);
await kim.side.getByLabel("Assignee").selectOption({ label: "Sam" });
await press(kim.side.getByRole("button", { name: "Close" }));
for (const width of [390, 320]) {
  await kim.page.setViewportSize({ width, height: 700 });
  const title = await kim.row("Pack the bags").locator(".text").evaluate((text: HTMLElement) => text.getBoundingClientRect().width);
  assert.ok(title > 120, `the title has ${title} points of ${width}`);
  assert.equal(await kim.page.evaluate(() => document.documentElement.scrollWidth), width);
}
await kim.page.setViewportSize({ width: 1280, height: 800 });
step("A task with a file, subtasks, comments and a person keeps a readable title on a phone");

const long = "long ".repeat(4_096);
await kim.openTask("Pack the bags");
await kim.add("New comment", long, kim.side);
await kim.message("Not saved. The text or the file is too large").waitFor();
assert.equal(await kim.side.getByLabel("New comment", { exact: true }).inputValue(), long.trim());
await kim.side.getByLabel("New comment", { exact: true }).fill("");
await kim.close("too large");
await kim.add("New task", long);
await kim.message("Not saved. The text or the file is too large").waitFor();
assert.equal(await kim.page.getByLabel("New task", { exact: true }).inputValue(), long.trim());
await kim.page.getByLabel("New task", { exact: true }).fill("");
await kim.close("too large");
step("A text that is too long comes back into its field");

const family = (await apiOf("Kim").all()).teams.find((team) => team.name === "Family")!;
await apiOf("Kim").setMember(family.id, idOf("Alex"), false);
const alex = await open(ALEX);
await alex.show("Family");
await alex.openTask("Reserve a hotel");
await alex.page.getByText("Read only").waitFor();
await alex.side.getByText("Three rooms").or(alex.side.getByLabel("Notes")).first().waitFor();
const changing = "main button:not(.title, .fold, .plain, .to-list):enabled, main form, aside select:enabled, aside form, aside input[type=file], aside .delete, aside :is(input, textarea):not(:read-only)";
assert.deepEqual(await alex.page.locator(changing).evaluateAll((all: Element[]) => all.map((each) => each.outerHTML)), []);
step("The page of a person who can only read offers no change");

const again = async (person: any, label: string) => press(person.page.locator("form", { has: person.page.getByLabel(label, { exact: true }) }).getByRole("button"));
await kim.show("Family");
await kim.openTask("Buy museum tickets");
const tooLong = "long ".repeat(4_096).trim();
await kim.side.getByLabel("Notes").fill(tooLong);
await kim.message("Not saved. The text or the file is too large").waitFor();
await kim.openTask("Pack the bags");
await wait(500);
await kim.openTask("Buy museum tickets");
assert.equal(await kim.side.getByLabel("Notes").inputValue(), tooLong);
await kim.side.getByLabel("Notes").fill("At noon");
await wait(1_500);
await kim.openTask("Pack the bags");
await kim.openTask("Buy museum tickets");
await kim.page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("aside textarea[aria-label=Notes]")?.value === "At noon");
if (await kim.message("too large").count()) await kim.close("too large");
await online.show("Family");
await kim.add("New project", "Museums");
await wait(3_000);
await online.comeBack();
await online.show("Museums");
await online.page.getByLabel("New task", { exact: true }).fill("Ask for a guide");
await press(kim.page.getByRole("button", { name: "Edit", exact: true }));
await press(kim.page.getByRole("button", { name: "Delete project" }));
await press(kim.page.getByRole("button", { name: "Delete project" }));
await wait(3_000);
await online.comeBack();
await online.message("'Museums' was deleted. Your text was not kept.").waitFor();
await online.close("was deleted");
step("A refused text waits for the return to its task, and a text for a deleted project is told");

// This browser keeps no copy, so each change waits for the cloud.
await online.show("Family");
servers.setDelay(KIM, 900);
await online.openTask("By keyboard");
await online.side.getByLabel("Notes").focus();
await online.page.keyboard.type("one");
await online.side.getByLabel("Title").focus();
await wait(100);
await online.side.getByLabel("Notes").focus();
await online.page.keyboard.press("End");
await online.page.keyboard.type(" two");
for (let i = 0; i < 20; i++) {
  await wait(150);
  assert.equal(await online.side.getByLabel("Notes").inputValue(), "one two");
}
servers.setDelay(KIM, 0);
// The cloud keeps the task, and its answer gets lost.
servers.setAnswers(KIM, false);
await online.add("New task", "Added once");
await online.message("Starkeep did not answer.").waitFor();
servers.setAnswers(KIM, true);
await wait(1_000);
assert.equal(await online.page.getByLabel("New task", { exact: true }).inputValue(), "Added once");
await again(online, "New task");
await wait(3_000);
assert.equal(await online.row("Added once").count(), 1);
step("A slow answer changes no typed text, and a second try after a lost answer adds nothing twice");

const breaksLate = async (route: any) => {
  if (route.request().method() === "GET") return route.continue();
  await wait(2_500);
  await route.abort();
};
await online.page.route("**/api/local-data/**", breaksLate);
await online.add("New task", "Came back first");
await online.add("New task", "Came back second");
await wait(7_000);
await online.page.unroute("**/api/local-data/**");
for (const title of ["Came back first", "Came back second"]) {
  assert.equal(await online.page.getByLabel("New task", { exact: true }).inputValue(), title);
  await again(online, "New task");
  await online.row(title).waitFor();
}
assert.equal(await online.page.getByLabel("New task", { exact: true }).inputValue(), "");
await wait(2_000);
step("Two texts that Todo could not save both come back");

// The connection breaks while the cloud creates the team, which nobody can use yet.
await kim.page.route("**/groups", breaksLate);
await kim.add("New team", "Choir");
await kim.add("New task", "Typed meanwhile");
await wait(500);
await kim.page.getByRole("heading", { name: "Family" }).waitFor();
assert.equal(await kim.page.getByLabel("New team", { exact: true }).inputValue(), "Choir");
await kim.message("You need a connection to create a team.").waitFor();
await kim.row("Typed meanwhile").waitFor();
await kim.page.unroute("**/groups");
// The cloud creates it, and its answer gets lost. The next try opens the same team.
servers.setAnswers(KIM, false);
await again(kim, "New team");
await wait(3_000);
servers.setAnswers(KIM, true);
assert.equal(await kim.page.getByLabel("New team", { exact: true }).inputValue(), "Choir");
await again(kim, "New team");
await kim.page.getByRole("heading", { name: "Choir" }).waitFor();
assert.equal(await kim.page.getByLabel("New team", { exact: true }).inputValue(), "");
assert.equal(await kim.page.locator("nav button.team", { hasText: "Choir" }).count(), 1);
await kim.add("New task", "Learn the song");
await kim.row("Learn the song").getByText(/^CHO-1$/).waitFor();
await kim.show("Family");
step("A team that the cloud did not create takes no text with it, and a second try creates it once");

await press(kim.page.getByRole("button", { name: /^People/ }));
await kim.page.getByLabel("Add a person").selectOption({ label: "Robin" });
await press(kim.page.getByRole("button", { name: "Add the person" }));
await kim.page.getByLabel("Access of Robin").waitFor();
await kim.openTask("By keyboard");
await kim.side.getByLabel("Assignee").selectOption({ label: "Robin" });
await wait(4_000);
assert.equal(await kim.side.getByLabel("Assignee").locator("option:checked").innerText(), "Robin");
assert.equal(await kim.page.locator(".problem").count(), 0);
await kim.page.getByLabel("Access of Robin").selectOption("read");
await kim.page.getByLabel("Access of Robin").selectOption("write");
await kim.add("New task", "Numbered soon");
await kim.row("Numbered soon").getByText(/^FAM-\d+$/).waitFor({ timeout: 8_000 });
await press(kim.page.getByRole("button", { name: "Remove Robin" }));
await press(kim.page.getByRole("button", { name: /^People/ }));
step("A person who just joined gets a task, and two quick changes of a right hold up nothing");

servers.setDelay(KIM, 1_200);
await kim.add("New task", "Collect the papers");
await kim.openTask("Collect the papers");
await kim.side.locator("input[type=file]").setInputFiles({ name: "papers.md", mimeType: "text/markdown", buffer: Buffer.from("# Papers") });
for (let i = 1; i <= 10; i++) {
  await kim.add("New comment", `Paper ${i}`, kim.side);
  await wait(300);
}
await kim.side.locator("button.file", { hasText: "papers.md" }).waitFor();
servers.setDelay(KIM, 0);
await kim.side.getByText("Add file").waitFor();
servers.setAnswers(KIM, false);
await kim.side.locator("input[type=file]").setInputFiles({ name: "lost.md", mimeType: "text/markdown", buffer: Buffer.from("# Lost") });
await kim.message("You need a connection to add a file.").waitFor();
servers.setAnswers(KIM, true);
await kim.add("New comment", "Another change", kim.side);
await wait(1_000);
await kim.close("You need a connection to add a file.");
// The answer about the first file comes after the one about both.
await kim.openTask("Reserve a hotel");
await wait(1_000);
let answers = 0;
await kim.page.route("**/files", async (route: any) => {
  const isFirst = answers++ === 0;
  const response = await route.fetch();
  if (isFirst) await wait(3_000);
  await route.fulfill({ response });
});
await kim.openTask("Collect the papers");
await kim.side.locator("input[type=file]").setInputFiles({ name: "more.md", mimeType: "text/markdown", buffer: Buffer.from("# More") });
await kim.side.locator("button.file", { hasText: "more.md" }).waitFor();
await wait(3_500);
await press(kim.side.locator("button.file", { hasText: "more.md" }));
await kim.page.getByRole("dialog").getByRole("heading", { name: "More" }).waitFor();
await press(kim.page.getByRole("dialog").getByRole("button", { name: "Close" }));
await kim.page.unroute("**/files");
step("A file arrives beside other changes, and a file that did not arrive stays told");

// In Safari, a click on a button takes the focus from a field and gives it to nothing.
await kim.page.getByLabel("New task", { exact: true }).focus();
await kim.page.getByLabel("New task", { exact: true }).evaluate((field: HTMLElement) => field.blur());
await kim.show("Trip to Boston");
await wait(500);
assert.equal(await kim.page.evaluate(() => document.activeElement?.tagName), "BODY");
await kim.show("Family");
step("A click moves the focus to no other button");

const tab = await kim.page.context().newPage();
await tab.goto(servers.urlOf(KIM));
await press(tab.getByRole("button", { name: "Sign out" }));
await tab.waitForURL("**/sign-in");
await kim.page.waitForURL("**/sign-in");
await tab.close();
await press(kim.page.getByRole("button", { name: "Sign in" }));
await kim.show("Family");
// A browser without a copy does the same.
const beside = await online.page.context().newPage();
await beside.goto(servers.urlOf(KIM));
await press(beside.getByRole("button", { name: "Sign out" }));
await online.page.waitForURL("**/sign-in");
await beside.close();
await press(online.page.getByRole("button", { name: "Sign in" }));
await online.show("Family");
step("A sign-out in one tab takes the teams off the other tab");

servers.setConnection(KIM, false);
await kim.add("New task", "Waits for Kim");
await kim.row("Waits for Kim").waitFor();
await wait(500);
servers.endSession(KIM);
servers.signInAs(KIM, ROBIN);
await kim.connect();
await kim.page.waitForURL("**/sign-in");
await press(kim.page.getByRole("button", { name: "Sign in" }));
await kim.page.getByRole("heading", { name: "My tasks" }).waitFor();
await wait(3_000);
assert.ok(!/Family|Waits for Kim/.test(await kim.page.content()));
// Kim signs in again, in another tab beside the page of Robin.
servers.signInAs(KIM, KIM);
await kim.comeBack();
await kim.page.waitForURL("**/sign-in");
await kim.page.goto(servers.urlOf(KIM));
await kim.show("Family");
await kim.row("Waits for Kim").getByText(/^FAM-\d+$/).waitFor();
assert.equal(await kim.row("Waits for Kim").count(), 1);
step("Two people at one browser see and send nothing of each other");

servers.signInAs(KIM, ROBIN);
await online.comeBack();
await online.page.getByText("Another person signed in. Reload the page.").waitFor();
assert.ok(!(await online.page.content()).includes("Family"));
servers.signInAs(KIM, KIM);
await online.page.reload();
await online.show("Family");
servers.setBusy(SAM, true);
const late = await open(SAM);
await late.page.getByText("Your teams did not load.").waitFor({ timeout: 60_000 });
servers.setBusy(SAM, false);
await press(late.page.getByRole("button", { name: "Sign in" }).or(late.page.getByRole("button", { name: "Try again" })));
await late.page.locator("nav, form").first().waitFor();
step("A page of another person says so, and teams that did not load get a second try");

await finish();
