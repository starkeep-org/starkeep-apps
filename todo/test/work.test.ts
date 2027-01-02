/** Todo's checks where no single change is wrong, and two changes that meet are. */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { Refusal } from "../src/entries";
import { noteTitles, refusedLines, type Titles } from "../src/refused";
import { search } from "../src/search";
import { DEFAULT_STATUSES, labelOf, statusOf, type Everything } from "../src/shared";
import {
  addComment, addProject, addTask, addTeam, changeTask, deleteComment, deleteProject, deleteTask, everything, find, forget, partsBelow,
  relate, setCode, setStatuses, textsOf, unrelate, withSameCode,
} from "../src/work";
import { Cloud } from "./memory";

const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const refused = (status: number, work: Promise<unknown>) =>
  assert.rejects(work, (err: unknown) => err instanceof Refusal && err.status === status);

let cloud: Cloud;
/** Sam owns "trip" and "home". Kim writes in "trip", and Alex reads it. */
beforeEach(() => {
  cloud = new Cloud();
  cloud.create("trip", "sam", { kim: "write", alex: "read" }, { code: "TRIP" });
  cloud.create("home", "sam", {}, { code: "HOME" });
});
const seen = (person = "sam"): Promise<Everything> => everything(cloud.as(person), person);
const taskOf = async (id: string) => (await seen()).tasks.find((task) => task.id === id)!;
const tripOf = async (person = "sam") => (await seen(person)).teams.find(({ id }) => id === "trip")!;

test("Reading writes nothing", async () => {
  cloud.task("trip", "a");
  cloud.rows("home", "teams").length = 0;
  const before = structuredClone(cloud.places);
  for (const person of ["sam", "kim", "alex", "robin"]) await seen(person);
  assert.deepEqual(cloud.places, before);
});

// Removed statuses
const shipped = { id: "shipped", name: "Shipped", done: true };
const withShipped = { ...DEFAULT_STATUSES, list: [...DEFAULT_STATUSES.list, shipped] };

test("A task with a status that the owner removed meanwhile keeps its name and stays finished", async () => {
  await setStatuses(cloud.as("sam"), "trip", withShipped);
  await setStatuses(cloud.as("sam"), "trip", { ...DEFAULT_STATUSES });
  cloud.task("trip", "a", { status: "shipped" });
  const { statuses } = await tripOf();
  assert.deepEqual(statusOf(statuses, (await taskOf("a")).status), shipped);
  assert.ok(!statuses.list.some(({ id }) => id === "shipped"));
  await refused(400, changeTask(cloud.as("kim"), "trip", "a", { status: "shipped" }));
  await changeTask(cloud.as("kim"), "trip", "a", { status: "todo" });
});

test("A removed status stays known after later changes, and counts once when it comes back", async () => {
  await setStatuses(cloud.as("sam"), "trip", withShipped);
  await setStatuses(cloud.as("sam"), "trip", { ...DEFAULT_STATUSES });
  await setStatuses(cloud.as("sam"), "trip", { ...DEFAULT_STATUSES, start: "backlog" });
  assert.deepEqual((await tripOf()).statuses.removed, [shipped]);
  await setStatuses(cloud.as("sam"), "trip", withShipped);
  const { list, removed } = (await tripOf()).statuses;
  assert.deepEqual([list.at(-1), removed], [shipped, []]);
});

test("The owner cannot remove a status that a task has", async () => {
  cloud.task("trip", "a", { status: "review" });
  const list = DEFAULT_STATUSES.list.filter(({ id }) => id !== "review");
  await refused(400, setStatuses(cloud.as("sam"), "trip", { ...DEFAULT_STATUSES, list }));
});

test("Many removed statuses do not fill the team's entry of 16 KiB", async () => {
  const name = "界".repeat(60);
  for (let round = 0; round < 4; round++) {
    const list = Array.from({ length: 29 }, (_, i) => ({ id: idOf(round * 100 + i), name, done: false }));
    await setStatuses(cloud.as("sam"), "trip", { list: [...list, shipped], start: list[0]!.id });
  }
  const stored = String(cloud.rows("trip", "teams")[0]!["statuses"]);
  assert.ok(Buffer.byteLength(stored) < 15.5 * 1024, `${Buffer.byteLength(stored)} bytes`);
});

test("Statuses and names that Todo cannot read count as the default ones", async () => {
  for (const statuses of ["{", "null", "[]", '{"list":[]}', '{"list":[{"id":"x"}],"start":"x"}']) {
    Object.assign(cloud.rows("trip", "teams")[0]!, { statuses, name: " ", code: "no code" });
    const { name, code, statuses: shown } = await tripOf();
    assert.deepEqual([name, code, shown], ["New team", "NT", DEFAULT_STATUSES]);
  }
});

test("A team takes its name, its code and its statuses from its owner's entry alone", async () => {
  for (const id of ["0", "zzz"]) cloud.rows("trip", "teams").push({ id, name: "Kim's", code: "KIM", statuses: null, created_by: "kim" });
  const { name, code } = await tripOf("alex");
  assert.deepEqual([name, code], ["trip", "TRIP"]);
});

// A person who left
test("A task of a person who left shows as unassigned, for everybody", async () => {
  cloud.task("trip", "a", { assignee: "kim" });
  cloud.task("trip", "b", { assignee: "sam" });
  assert.equal((await taskOf("a")).assignee, "kim");
  cloud.places.get("trip")!.people.delete("kim");
  for (const person of ["sam", "alex"]) {
    assert.deepEqual((await seen(person)).tasks.map(({ assignee }) => assignee), [null, "sam"]);
  }
  await refused(400, changeTask(cloud.as("sam"), "trip", "a", { assignee: "kim" }));
});

// Circles
test("Two tasks that became a part of each other both show, and one change ends the circle", async () => {
  for (const id of ["a", "b", "c"]) cloud.task("trip", id);
  await changeTask(cloud.as("sam"), "trip", "a", { parent_id: "b" });
  await refused(400, changeTask(cloud.as("sam"), "trip", "b", { parent_id: "a" }));
  Object.assign(cloud.rows("trip", "tasks")[1]!, { parent_id: "a" });
  const { tasks } = await seen();
  assert.deepEqual(tasks.map(({ id, parent_id }) => [id, parent_id]), [["a", "b"], ["b", "a"], ["c", null]]);
  assert.deepEqual([...partsBelow(tasks, "a")].sort(), ["a", "b"]);
  // A task outside the circle can still become a part of one in it.
  await changeTask(cloud.as("sam"), "trip", "c", { parent_id: "a" });
  await changeTask(cloud.as("sam"), "trip", "b", { parent_id: null });
  assert.deepEqual([...partsBelow((await seen()).tasks, "b")].sort(), ["a", "b", "c"]);
});

// Missing links
test("A link to a task that is gone stays out", async () => {
  cloud.task("trip", "a", { parent_id: "gone" });
  cloud.task("trip", "b", { parent_id: "elsewhere" });
  cloud.task("home", "elsewhere");
  cloud.rows("trip", "relations").push({ a: "a", b: "gone", a_team: "trip", b_team: "trip" });
  cloud.rows("trip", "comments").push({ id: "late", task_id: "gone", text: "Too late", created_by: "sam", created_at: "" });
  cloud.rows("trip", "attachments").push({ id: "file", task_id: "gone", name: "x", created_at: "" });
  const { tasks, relations, comments, attachments } = await seen();
  assert.deepEqual(tasks.map(({ parent_id }) => parent_id), [null, null, null]);
  assert.deepEqual([relations, comments, attachments], [[], [], []]);
  await relate(cloud.as("sam"), { team: "trip", id: "a" }, { team: "trip", id: "too-late" });
  assert.deepEqual((await seen()).relations, []);
  await refused(400, changeTask(cloud.as("sam"), "trip", "a", { parent_id: "gone" }));
});

test("A task of a deleted project counts as a task without one, and the deletion changes no task", async () => {
  await addProject(cloud.as("kim"), "trip", { id: idOf(1), name: " Rome " });
  await addTask(cloud.as("kim"), "trip", { id: idOf(2), title: "Pack", project_id: idOf(1) });
  const before = structuredClone(cloud.rows("trip", "tasks"));
  assert.deepEqual((await seen()).projects, [{ id: idOf(1), team_id: "trip", name: "Rome" }]);
  assert.equal((await taskOf(idOf(2))).project_id, idOf(1));
  assert.deepEqual(search(await seen(), "rome", {}).map(({ task, excerpt }) => [task.id, excerpt]), [[idOf(2), "Rome"]]);
  await deleteProject(cloud.as("kim"), "trip", idOf(1));
  assert.equal((await taskOf(idOf(2))).project_id, null);
  assert.deepEqual(cloud.rows("trip", "tasks"), before);
});

test("A task takes no project of another team", async () => {
  await addProject(cloud.as("sam"), "home", { id: idOf(1), name: "Roof" });
  cloud.task("trip", "a");
  await refused(400, changeTask(cloud.as("sam"), "trip", "a", { project_id: idOf(1) }));
  Object.assign(cloud.rows("trip", "tasks")[0]!, { project_id: idOf(1) });
  assert.equal((await taskOf("a")).project_id, null);
});

// Double relations
test("A relation that two teams hold shows once, and a removal removes both", async () => {
  cloud.task("trip", "a");
  cloud.task("home", "b");
  const pair = { a: "a", b: "b", a_team: "trip", b_team: "home" };
  for (const team of ["trip", "home"]) cloud.rows(team, "relations").push({ ...pair });
  assert.equal((await seen()).relations.length, 1);
  await unrelate(cloud.as("sam"), { team: "home", id: "b" }, { team: "trip", id: "a" });
  assert.deepEqual([cloud.rows("trip", "relations"), cloud.rows("home", "relations")], [[], []]);
});

// Equal codes
test("Two teams that got one code each name the other, and a new code ends it", async () => {
  await refused(400, setCode(cloud.as("sam"), "home", "sam", "trip"));
  Object.assign(cloud.rows("home", "teams")[0]!, { code: "TRIP" });
  cloud.create("kims", "kim", { sam: "read" }, { code: "TRIP" });
  const others = async () => {
    const { teams } = await seen();
    return Object.fromEntries(teams.map((team) => [team.id, withSameCode(teams, team)?.id]));
  };
  assert.deepEqual(await others(), { trip: "home", home: "trip", kims: undefined });
  await setCode(cloud.as("sam"), "home", "sam", "house");
  assert.deepEqual(await others(), { trip: undefined, home: undefined, kims: undefined });
});

// Comments
test("The author and the team's owner delete a comment, and nobody else", async () => {
  cloud.task("trip", "a");
  await addComment(cloud.as("sam"), "trip", "a", { id: idOf(1), text: " By Sam " });
  await addComment(cloud.as("kim"), "trip", "a", { id: idOf(2), text: "By Kim" });
  assert.deepEqual((await textsOf(cloud.as("alex"), "trip", "a")).comments, { [idOf(1)]: "By Sam", [idOf(2)]: "By Kim" });
  assert.deepEqual(await find(cloud.as("alex"), "kim"), { trip: { a: { kim: "By Kim" } } });
  await refused(403, deleteComment(cloud.as("kim"), "trip", idOf(1)));
  await refused(403, deleteComment(cloud.as("alex"), "trip", idOf(1)));
  await deleteComment(cloud.as("sam"), "trip", idOf(2));
  assert.deepEqual((await seen()).comments.map(({ id }) => id), [idOf(1)]);
});

test("A deletion of a task changes no other entry, and its parts stay", async () => {
  for (const id of ["a", "b"]) cloud.task("trip", id, id === "b" ? { parent_id: "a" } : {});
  await addComment(cloud.as("sam"), "trip", "a", { id: idOf(1), text: "By Sam" });
  const part = structuredClone(cloud.rows("trip", "tasks")[1]);
  await deleteTask(cloud.as("kim"), "trip", "a");
  assert.deepEqual(cloud.rows("trip", "tasks"), [part]);
  const { tasks, comments } = await seen();
  assert.deepEqual([tasks.map(({ id, parent_id }) => [id, parent_id]), comments], [[["b", null]], []]);
});

test("A comment without a text stays out, and so does the text of an old one", async () => {
  cloud.task("trip", "a");
  cloud.rows("trip", "comments").push({ id: "old", task_id: "a", text: null, created_by: "kim", created_at: "" });
  cloud.rows("trip", "texts").push({ id: "old", task_id: "a", text: "Old words" }, { id: "a", task_id: "a", text: "Notes" });
  assert.deepEqual((await seen()).comments, []);
  assert.deepEqual(await find(cloud.as("sam"), "words"), {});
  assert.equal((await textsOf(cloud.as("sam"), "trip", "a")).notes, "Notes");
});

test("A search counts every word, also in a long query", async () => {
  cloud.task("trip", "a");
  const words = "one two three four five six seven eight nine ten eleven twelve";
  await changeTask(cloud.as("kim"), "trip", "a", { notes: words });
  assert.deepEqual(search(await seen(), words, await find(cloud.as("sam"), words)).map(({ task }) => task.id), ["a"]);
});

// Numbers
test("A task shows the end of its ID until Starkeep numbered it", async () => {
  await addTask(cloud.as("kim"), "trip", { id: idOf(7), title: "One", number: 5 });
  const label = async () => labelOf(await tripOf(), await taskOf(idOf(7)));
  assert.equal(await label(), "000007");
  Object.assign(cloud.rows("trip", "tasks")[0]!, { number: 3 });
  assert.equal(await label(), "TRIP-3");
});

test("A new team gets a code that no other team of its owner has", async () => {
  for (const [n, name] of ["Garden", "Garage", "Garden"].entries()) await addTeam(cloud.as("sam"), "sam", { id: `new${n}`, name });
  assert.deepEqual([0, 1, 2].map((n) => cloud.rows(`new${n}`, "teams")[0]!["code"]), ["GAR", "GAR2", "GAR3"]);
  await refused(400, addTeam(cloud.as("sam"), "sam", { id: "new3", name: " " }));
});

// Changes that the cloud did not take
test("The page says once for each task what the cloud did not keep, and the line goes when the person closes it", async () => {
  cloud.task("trip", "hotel", { title: "Book hotel" });
  cloud.task("trip", "train", { title: "Book the train" });
  await addProject(cloud.as("sam"), "trip", { id: idOf(9), name: "Rome" });
  const titles: Titles = new Map();
  noteTitles(titles, await seen());
  cloud.rows("trip", "tasks").shift();
  let n = 0;
  const change = (code: string, table: string, key: object, changes: object) =>
    cloud.refused.push({ id: `r${n++}`, team: "trip", table, key: { ...key }, changes: { ...changes }, code, refusedAt: "" });
  change("after-deletion", "tasks", { id: "hotel" }, { title: "Book a small hotel" });
  change("parent-deleted", "comments", { id: "c" }, { task_id: "hotel", text: "Two nights" });
  change("parent-deleted", "texts", { id: "hotel" }, { task_id: "hotel", text: "By the sea" });
  change("after-deletion", "tasks", { id: "never-seen" }, { status: "done" });
  change("read-only", "tasks", { id: "new" }, { title: "Pack" });
  change("read-only", "relations", { a: "new2", b: "train" }, {});
  change("after-deletion", "projects", { id: idOf(9) }, { name: "Roma" });
  change("something-else", "tasks", { id: "train" }, { status: "done" });
  const told = async () => refusedLines(await seen(), titles).map(({ title, text, changes }) => `${title}: ${text} ${changes.join()}`);
  assert.deepEqual(await told(), [
    "Book hotel: was deleted. Your change was not kept. r0,r1,r2",
    "null: was deleted. Your change was not kept. r3",
    "Pack: was not saved. You can only read this team. r4",
    "Book the train: was not saved. You can only read this team. r5",
    "Rome: was deleted. Your change was not kept. r6",
    "Book the train: was not saved. r7",
  ]);
  await forget(cloud.as("sam"), "trip", ["r0", "r1", "r2"]);
  assert.equal((await told()).length, 5);
});
