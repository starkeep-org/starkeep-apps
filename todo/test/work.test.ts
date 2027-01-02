/** Todo's checks where no single change is wrong, and two changes that meet are. */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { Refusal, type Row } from "../src/entries";
import { noteTitles, refusedLines, type Titles } from "../src/refused";
import { search } from "../src/search";
import { DEFAULT_STATUSES, labelOf, statusOf, type Everything } from "../src/shared";
import {
  addComment, addProject, addStatus, addTask, addTeam, changeTask, deleteComment, deleteProject, deleteTask, everything, find, finishStatus,
  firstEntries, forget, moveStatus, partsBelow, relate, removeStatus, renameStatus, setCode, setStart, textsOf, unrelate, withSameCode,
} from "../src/work";
import { Cloud } from "./memory";

const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const refused = (status: number, work: Promise<unknown>) =>
  assert.rejects(work, (err: unknown) => err instanceof Refusal && err.status === status);

let cloud: Cloud;
/** Sam owns "trip" and "home". Kim writes in "trip", and Alex reads it. */
beforeEach(() => {
  cloud = new Cloud();
  cloud.create("trip", "sam", { kim: "write", alex: "read" }, firstEntries("trip", "TRIP"));
  cloud.create("home", "sam", {}, firstEntries("home", "HOME"));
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

// Statuses
const waiting = idOf(900);
/** A change that another device of Sam made at the same moment, past the checks. */
const meanwhile = (id: string, fields: Row) => Object.assign(cloud.rows("trip", "statuses").find((row) => row["id"] === id)!, fields);
const listOf = async () => (await tripOf()).statuses.list.map(({ id }) => id);

test("A new team has the default statuses", async () => {
  await addTeam(cloud.as("kim"), "kim", { id: "new", name: "New" });
  assert.deepEqual((await seen("kim")).teams.find(({ id }) => id === "new")!.statuses, DEFAULT_STATUSES);
});

test("A task with a status that the owner removed meanwhile keeps its name and stays finished", async () => {
  await addStatus(cloud.as("sam"), "trip", { id: waiting, name: "Shipped" });
  await finishStatus(cloud.as("sam"), "trip", waiting, true);
  await removeStatus(cloud.as("sam"), "trip", waiting);
  cloud.task("trip", "a", { status: waiting });
  const { statuses } = await tripOf();
  assert.deepEqual(statusOf(statuses, (await taskOf("a")).status), { id: waiting, name: "Shipped", done: true });
  assert.deepEqual(statuses.list, DEFAULT_STATUSES.list);
  await refused(400, changeTask(cloud.as("kim"), "trip", "a", { status: waiting }));
  await changeTask(cloud.as("kim"), "trip", "a", { status: "todo" });
});

test("The owner cannot remove a status that a task has", async () => {
  cloud.task("trip", "a", { status: "review" });
  await refused(400, removeStatus(cloud.as("sam"), "trip", "review"));
  await removeStatus(cloud.as("sam"), "trip", "blocked");
  assert.deepEqual(await listOf(), ["backlog", "todo", "doing", "review", "done", "duplicate"]);
});

test("A team keeps a status for new tasks and a finished one", async () => {
  const sam = cloud.as("sam");
  await removeStatus(sam, "trip", "duplicate");
  for (const change of [
    removeStatus(sam, "trip", "todo"), finishStatus(sam, "trip", "todo", true), setStart(sam, "trip", "done"), setStart(sam, "trip", "gone"),
    removeStatus(sam, "trip", "done"), finishStatus(sam, "trip", "done", false),
  ]) await refused(400, change);
  assert.deepEqual(await listOf(), ["backlog", "blocked", "todo", "doing", "review", "done"]);
});

test("The status of new tasks stays, and is not finished, when another device removed or finished it", async () => {
  await setStart(cloud.as("sam"), "trip", "backlog");
  meanwhile("backlog", { removed: true, done: true });
  const { list, start } = (await tripOf()).statuses;
  assert.deepEqual([list[0], start], [DEFAULT_STATUSES.list[0], "backlog"]);
  await addTask(cloud.as("kim"), "trip", { id: idOf(1), title: "New" });
  assert.equal((await taskOf(idOf(1))).status, "backlog");
});

test("The owner can finish a status again after two devices took away both finished ones", async () => {
  await finishStatus(cloud.as("sam"), "trip", "done", false);
  meanwhile("duplicate", { done: false });
  assert.ok((await tripOf()).statuses.list.every(({ done }) => !done));
  await addStatus(cloud.as("sam"), "trip", { id: waiting, name: "Waiting" });
  assert.equal((await listOf()).at(-1), waiting);
  await finishStatus(cloud.as("sam"), "trip", "done", true);
  assert.deepEqual((await tripOf()).statuses.list.filter(({ done }) => done).map(({ id }) => id), ["done"]);
});

test("A new status stands before the finished ones, and a second try adds it once", async () => {
  for (let round = 0; round < 2; round++) await addStatus(cloud.as("sam"), "trip", { id: waiting, name: " Waiting " });
  const { list } = (await tripOf()).statuses;
  assert.deepEqual(list.slice(-3).map(({ name }) => name), ["Waiting", "Done", "Duplicate"]);
  assert.equal(list.length, 8);
});

test("A change of one status leaves the entries of the others alone", async () => {
  const sam = cloud.as("sam");
  const before = structuredClone(cloud.rows("trip", "statuses"));
  await renameStatus(sam, "trip", "blocked", "Stuck");
  await moveStatus(sam, "trip", "blocked", "done");
  await finishStatus(sam, "trip", "blocked", true);
  const others = (rows: Row[]) => rows.filter((row) => row["id"] !== "blocked");
  assert.deepEqual(others(cloud.rows("trip", "statuses")), others(before));
  assert.deepEqual(await listOf(), ["backlog", "todo", "doing", "review", "blocked", "done", "duplicate"]);
});

test("The order holds after many moves, and between statuses that two devices put in one place", async () => {
  const expected = DEFAULT_STATUSES.list.map(({ id }) => id);
  for (let round = 0; round < 200; round++) {
    const [moved] = expected.splice(1, 1);
    expected.splice(2, 0, moved!);
    await moveStatus(cloud.as("sam"), "trip", moved!, expected[3]!);
    assert.deepEqual(await listOf(), expected);
  }
  for (const id of ["doing", "review"]) meanwhile(id, { position: 1 });
  meanwhile("todo", { position: 1 });
  const [first, ...tied] = (await listOf()).filter((id) => ["doing", "review", "todo"].includes(id));
  await moveStatus(cloud.as("sam"), "trip", "backlog", tied[0]!);
  const order = await listOf();
  assert.deepEqual(order.slice(order.indexOf(first!), order.indexOf(first!) + 4), [first, "backlog", ...tied]);
  await moveStatus(cloud.as("sam"), "trip", "done", null);
  assert.equal((await listOf()).at(-1), "done");
});

test("A name and a code that Todo cannot read count as the default ones", async () => {
  Object.assign(cloud.rows("trip", "teams")[0]!, { name: " ", code: "no code" });
  const { name, code } = await tripOf();
  assert.deepEqual([name, code], ["New team", "NT"]);
});

test("A team takes its name, its code and its statuses from its owner's entries alone", async () => {
  for (const id of ["0", "zzz"]) {
    cloud.rows("trip", "teams").push({ id, name: "Kim's", code: "KIM", start: "done", created_by: "kim" });
    cloud.rows("trip", "statuses").push({ id, name: "Kim's", done: false, position: -1, removed: false, created_by: "kim" });
  }
  const { name, code, statuses } = await tripOf("alex");
  assert.deepEqual([name, code, statuses], ["trip", "TRIP", DEFAULT_STATUSES]);
  await refused(400, changeTask(cloud.as("kim"), "trip", "a", { status: "zzz" }));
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
  // A page that does not know of it yet can still choose the person.
  await changeTask(cloud.as("sam"), "trip", "b", { assignee: "kim" });
  assert.equal((await taskOf("b")).assignee, null);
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
  cloud.create("kims", "kim", { sam: "read" }, firstEntries("kims", "TRIP"));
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
  change("parent-deleted", "notes", { task_id: "hotel" }, { text: "By the sea" });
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
