/**
 * Two people who type: what a person typed stays or is told. Run `pnpm walk:typing firefox` for another browser than Chromium.
 */
import assert from "node:assert/strict";
import { finish, KIM, open, press, servers, step, wait } from "./browsers";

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

await finish();
