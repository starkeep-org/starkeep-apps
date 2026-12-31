/** Checks who can read and change what, through the servers of the four people. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PERSON_HEADER, type Everything, type Texts } from "../src/shared";
import { storeFor } from "../src/server/store";
import { ask, attach, callerOf, idOf, PNG, startPeople, type Name } from "./people";

const appOf = startPeople(() => "");
const call = (name: Name, method: string, path: string, body?: unknown) => ask(appOf(name), method, path, body);
const all = async (name: Name): Promise<Everything> => {
  const { status, body } = await call(name, "GET", "all");
  assert.equal(status, 200, JSON.stringify(body));
  return body as Everything;
};
const textsOf = async (name: Name, id: string) => (await call(name, "GET", `tasks/${id}/texts`)).body as Texts;
async function expect(status: number, name: Name, method: string, path: string, body?: unknown) {
  const answer = await call(name, method, path, body);
  assert.equal(answer.status, status, `${name}: ${method} ${path} → ${answer.status} ${JSON.stringify(answer.body)}`);
}

const project = randomUUID();
const task = randomUUID();
const comment = randomUUID();
const member = (name: Name) => `projects/${project}/members/${idOf(name)}`;

// Everybody starts with one project.
assert.deepEqual((await all("Robin")).projects.map((p) => p.name), ["My tasks"]);

// The happy path.
await expect(200, "Sam", "POST", "projects", { id: project, name: "Kitchen" });
await expect(200, "Sam", "PUT", member("Kim"), { canWrite: true });
await expect(200, "Sam", "PUT", member("Alex"), { canWrite: false });
await expect(200, "Sam", "POST", `projects/${project}/tasks`, { id: task, title: "Paint", assignee: idOf("Kim") });
await expect(200, "Kim", "POST", `tasks/${task}/comments`, { id: comment, text: "Green?" });
await expect(200, "Kim", "PATCH", `tasks/${task}`, { status: "done" });
for (const name of ["Sam", "Kim", "Alex"] as const) {
  const seen = await all(name);
  const found = seen.tasks.find((t) => t.id === task);
  assert.equal(found?.status, "done");
  assert.equal(found?.assignee, idOf("Kim"));
  assert.deepEqual(seen.comments.map((c) => [c.id, c.created_by]), [[comment, idOf("Kim")]]);
  assert.deepEqual((await textsOf(name, task)).comments, { [comment]: "Green?" });
}

// Notes and comments' texts stay out of the load of all tasks, and only readers of the project find them.
await expect(200, "Kim", "PATCH", `tasks/${task}`, { notes: "Two coats of paint" });
assert.ok(!JSON.stringify(await all("Sam")).includes("coats"));
for (const name of ["Sam", "Kim", "Alex"] as const) {
  assert.equal((await textsOf(name, task)).notes, "Two coats of paint");
  assert.deepEqual((await call(name, "GET", "find?q=COATS%20green%20zebra")).body, {
    [task]: { coats: "Two coats of paint", green: "Green?" },
  });
}
assert.deepEqual((await call("Robin", "GET", "find?q=coats")).body, {});
await expect(404, "Robin", "GET", `tasks/${task}/texts`);
await expect(403, "Alex", "PATCH", `tasks/${task}`, { notes: "No" });
await expect(200, "Kim", "PATCH", `tasks/${task}`, { notes: null });
assert.equal((await textsOf("Sam", task)).notes, null);

// Texts from before the table `texts` move at the next load, and a newer text stays.
{
  const store = storeFor(callerOf("Kim"));
  const [old, oldComment, newer] = [randomUUID(), randomUUID(), randomUUID()];
  const row = { project_id: project, status: "todo", assignee: null, created_at: new Date().toISOString() };
  await store.add("tasks", { ...row, id: old, title: "Old", notes: "Old notes" });
  await store.add("tasks", { ...row, id: newer, title: "Newer", notes: "Older notes" });
  await store.add("texts", { id: newer, project_id: project, task_id: newer, text: "Newer notes" });
  await store.add("comments", { id: oldComment, project_id: project, task_id: old, text: "Old comment", created_at: row.created_at });
  const before = await textsOf("Alex", old);
  await all("Alex");
  assert.deepEqual(before, { notes: "Old notes", comments: { [oldComment]: "Old comment" } });
  assert.deepEqual(await textsOf("Alex", old), before);
  assert.equal((await textsOf("Alex", newer)).notes, "Newer notes");
  assert.equal((await store.list<{ notes: string | null }>("tasks", { id: old }))[0]!.notes, null);
  await expect(200, "Kim", "DELETE", `tasks/${old}`);
  await expect(200, "Kim", "DELETE", `tasks/${newer}`);
  assert.deepEqual(await store.list("texts", { task_id: old }), []);
}

// A page that shows Sam's tasks saves nothing once Kim signed in.
for (const [shown, status] of [["Sam", 409], ["Kim", 200]] as const) {
  const headers = { "content-type": "application/json", origin: "http://localhost", host: "localhost", [PERSON_HEADER]: idOf(shown) };
  const res = await appOf("Kim").request(`http://localhost/api/tasks/${task}`, { method: "PATCH", headers, body: '{"title":"Paint"}' });
  assert.equal(res.status, status);
}

// A reader changes nothing.
await expect(403, "Alex", "POST", `projects/${project}/tasks`, { id: randomUUID(), title: "No" });
await expect(403, "Alex", "PATCH", `tasks/${task}`, { status: "todo" });
await expect(403, "Alex", "DELETE", `tasks/${task}`);
await expect(403, "Alex", "POST", `tasks/${task}/comments`, { id: randomUUID(), text: "No" });
await expect(403, "Alex", "DELETE", `comments/${comment}`);
// Only the owner changes the project and its people.
for (const name of ["Kim", "Alex"] as const) {
  await expect(403, name, "PATCH", `projects/${project}`, { name: "No" });
  await expect(403, name, "DELETE", `projects/${project}`);
  await expect(403, name, "PUT", member("Robin"), { canWrite: true });
  await expect(403, name, "DELETE", member("Kim"));
}
// Somebody else learns nothing about the project.
const robin = await all("Robin");
assert.ok(!JSON.stringify(robin).includes(project) && robin.tasks.length === 0 && robin.comments.length === 0);
await expect(404, "Robin", "PATCH", `projects/${project}`, { name: "No" });
await expect(404, "Robin", "DELETE", `projects/${project}`);
await expect(404, "Robin", "PUT", member("Robin"), { canWrite: true });
await expect(404, "Robin", "DELETE", member("Kim"));
await expect(404, "Robin", "POST", `projects/${project}/tasks`, { id: randomUUID(), title: "No" });
await expect(404, "Robin", "PATCH", `tasks/${task}`, { title: "No" });
await expect(404, "Robin", "DELETE", `tasks/${task}`);
await expect(404, "Robin", "POST", `tasks/${task}/comments`, { id: randomUUID(), text: "No" });
await expect(404, "Robin", "DELETE", `comments/${comment}`);
// The author and the project's owner delete a comment, and another writer does not.
const [bySam, byKim] = [randomUUID(), randomUUID()];
await expect(200, "Sam", "POST", `tasks/${task}/comments`, { id: bySam, text: "By Sam" });
await expect(200, "Kim", "POST", `tasks/${task}/comments`, { id: byKim, text: "By Kim" });
await expect(403, "Kim", "DELETE", `comments/${bySam}`);
await expect(200, "Kim", "DELETE", `comments/${byKim}`);
await expect(200, "Sam", "DELETE", `comments/${comment}`);
await expect(200, "Kim", "POST", `tasks/${task}/comments`, { id: comment, text: "Again?" });
await expect(200, "Kim", "POST", `tasks/${task}/comments`, { id: randomUUID(), text: "Stays until the end" });
// An assignee can read the project.
await expect(400, "Sam", "PATCH", `tasks/${task}`, { assignee: idOf("Robin") });
await expect(200, "Sam", "PATCH", `tasks/${task}`, { assignee: idOf("Alex") });
// A task cannot move into another project.
await expect(200, "Kim", "PATCH", `tasks/${task}`, { project_id: `first-${idOf("Kim")}` });
assert.equal((await all("Sam")).tasks[0]?.project_id, project);

// A project starts with six statuses, and its owner alone changes them.
const statuses = (await all("Kim")).projects.find((p) => p.id === project)!.statuses;
assert.deepEqual(statuses.list.map((s) => s.name), ["Backlog", "Blocked", "Todo", "In Progress", "In Review", "Done"]);
const own = { ...statuses, list: [{ id: "waiting", name: "Waiting", done: false }, ...statuses.list] };
await expect(400, "Kim", "PATCH", `tasks/${task}`, { status: "waiting" });
await expect(403, "Kim", "PUT", `projects/${project}/statuses`, own);
await expect(404, "Robin", "PUT", `projects/${project}/statuses`, own);
await expect(200, "Sam", "PUT", `projects/${project}/statuses`, own);
await expect(200, "Kim", "PATCH", `tasks/${task}`, { status: "waiting" });
await expect(400, "Sam", "PUT", `projects/${project}/statuses`, statuses);
await expect(400, "Sam", "PUT", `projects/${project}/statuses`, { ...own, start: "done" });
await expect(400, "Sam", "PUT", `projects/${project}/statuses`, { ...own, list: own.list.filter((s) => !s.done) });
await expect(200, "Kim", "PATCH", `tasks/${task}`, { status: "done" });
await expect(200, "Sam", "PUT", `projects/${project}/statuses`, statuses);

// A task is a part of one other task of the same project, and never of itself.
const [part, partOfPart, elsewhere] = [randomUUID(), randomUUID(), randomUUID()];
await expect(200, "Kim", "POST", `projects/${project}/tasks`, { id: part, title: "Buy paint", parent_id: task });
await expect(200, "Kim", "POST", `projects/${project}/tasks`, { id: partOfPart, title: "Pick a color", parent_id: part });
await expect(400, "Kim", "PATCH", `tasks/${task}`, { parent_id: task });
await expect(400, "Kim", "PATCH", `tasks/${task}`, { parent_id: partOfPart });
await expect(200, "Kim", "POST", `projects/first-${idOf("Kim")}/tasks`, { id: elsewhere, title: "Kim's own" });
await expect(400, "Kim", "PATCH", `tasks/${part}`, { parent_id: elsewhere });
await expect(403, "Alex", "PATCH", `tasks/${part}`, { parent_id: null });
await expect(404, "Robin", "PATCH", `tasks/${part}`, { parent_id: null });

// Related tasks may belong to two projects, and only people who read both see the relation.
const relate = (one: string, other: string) => `tasks/${one}/relations/${other}`;
await expect(200, "Kim", "PUT", relate(task, partOfPart));
await expect(200, "Kim", "PUT", relate(partOfPart, task));
await expect(200, "Kim", "PUT", relate(elsewhere, task));
await expect(400, "Kim", "PUT", relate(task, task));
await expect(403, "Alex", "PUT", relate(task, part));
await expect(404, "Robin", "PUT", relate(task, part));
await expect(404, "Sam", "PUT", relate(task, elsewhere));
await expect(404, "Sam", "DELETE", relate(task, elsewhere));
assert.equal((await all("Kim")).relations.length, 2);
for (const name of ["Sam", "Alex"] as const) {
  const seen = await all(name);
  assert.equal(seen.relations.length, 1);
  assert.ok(!JSON.stringify(seen).includes(elsewhere));
}
await expect(200, "Sam", "DELETE", relate(task, partOfPart));
assert.equal((await all("Sam")).relations.length, 0);

// A deleted task keeps its parts and loses its relations.
await expect(200, "Kim", "PUT", relate(part, elsewhere));
await expect(200, "Kim", "DELETE", `tasks/${part}`);
const afterDelete = await all("Kim");
assert.equal(afterDelete.tasks.find((t) => t.id === partOfPart)?.parent_id, null);
assert.equal(afterDelete.relations.length, 1);
await expect(200, "Kim", "DELETE", `tasks/${partOfPart}`);

// The cloud numbers the tasks of a project from 1. Two people who add at once never get one number twice.
const seenBy = async (name: Name) => {
  const seen = await all(name);
  return { code: seen.projects.find((p) => p.id === project)!.code, tasks: seen.tasks.filter((t) => t.project_id === project) };
};
const numbersOf = async (name: Name) => (await seenBy(name)).tasks.map((t) => t.number);
assert.equal((await seenBy("Sam")).code, "KIT");
assert.deepEqual(await numbersOf("Sam"), [1]);
const together = Array.from({ length: 8 }, () => randomUUID());
await Promise.all(together.map((id, i) =>
  expect(200, i % 2 ? "Sam" : "Kim", "POST", `projects/${project}/tasks`, { id, title: `At once ${i}` })));
const numbers = await numbersOf("Kim");
assert.equal(new Set(numbers).size, 9);
assert.ok(numbers.every((n) => typeof n === "number"));
assert.deepEqual(await numbersOf("Alex"), numbers);
// A task that arrives without the server, as from a computer that was offline, gets its number at the next
// load. Two people who load at once see the same number.
const late = randomUUID();
await storeFor(callerOf("Kim")).add("tasks", { id: late, project_id: project, title: "Late", notes: null, status: "todo", assignee: null, created_at: new Date().toISOString() });
const lateFor = await Promise.all((["Sam", "Kim", "Alex"] as const).map(async (name) => (await seenBy(name)).tasks.find((t) => t.id === late)?.number));
const top = Math.max(...(numbers as number[]));
assert.deepEqual(lateFor, [top + 1, top + 1, top + 1]);
// A number does not come back after its task is gone.
await expect(200, "Kim", "DELETE", `tasks/${late}`);
const next = randomUUID();
await expect(200, "Kim", "POST", `projects/${project}/tasks`, { id: next, title: "Next" });
assert.equal((await seenBy("Kim")).tasks.find((t) => t.id === next)?.number, top + 2);
for (const id of [...together, next]) await expect(200, "Kim", "DELETE", `tasks/${id}`);
// Only the owner changes the code, and a new name of the project keeps it.
await expect(403, "Kim", "PUT", `projects/${project}/code`, { code: "NO" });
await expect(404, "Robin", "PUT", `projects/${project}/code`, { code: "NO" });
for (const code of ["", "A-B", "1A", "TOOLONG"]) await expect(400, "Sam", "PUT", `projects/${project}/code`, { code });
// Two projects of one owner never have the same code.
const second = randomUUID();
await expect(200, "Sam", "POST", "projects", { id: second, name: "Kitten" });
assert.equal((await all("Sam")).projects.find((p) => p.id === second)?.code, "KIT2");
await expect(400, "Sam", "PUT", `projects/${second}/code`, { code: "kit" });
await expect(200, "Sam", "DELETE", `projects/${second}`);
await expect(200, "Sam", "PUT", `projects/${project}/code`, { code: "cook" });
await expect(200, "Sam", "PATCH", `projects/${project}`, { name: "Kitchen and hall" });
assert.equal((await seenBy("Alex")).code, "COOK");

// Files: a writer adds and removes them, a reader opens them, and nobody else learns of them.
const linksFor = async (name: Name, id: string) => (await call(name, "GET", `tasks/${id}/files`)).body as { links: Record<string, string> };
const note = Buffer.from("# Colors\n\nGreen");
const plan = await attach(appOf("Kim"), task, "colors.md", "text/markdown", note);
const photo = await attach(appOf("Sam"), task, "wall.png", "image/png", PNG);
assert.deepEqual([plan.status, photo.status], [200, 200]);
for (const name of ["Sam", "Kim", "Alex"] as const) {
  assert.deepEqual((await all(name)).attachments.map((a) => [a.name, a.type, a.size]), [["colors.md", "text/markdown", note.length], ["wall.png", "image/png", PNG.length]]);
  const { links } = await linksFor(name, task);
  assert.equal(await (await fetch(links[plan.id]!)).text(), note.toString());
  assert.equal((await fetch(links[photo.id]!)).headers.get("content-type"), "image/png");
}
const hash = "0".repeat(64);
assert.equal((await attach(appOf("Alex"), task, "no.png", "image/png", PNG)).status, 403);
assert.equal((await attach(appOf("Robin"), task, "no.png", "image/png", PNG)).status, 404);
assert.equal((await attach(appOf("Kim"), task, "no.svg", "image/svg+xml", PNG)).status, 400);
await expect(400, "Kim", "POST", `tasks/${task}/uploads`, { type: "image/png", size: 26 * 1024 * 1024, hash });
await expect(400, "Kim", "POST", `tasks/${task}/uploads`, { type: "image/png", size: 0, hash });
await expect(404, "Robin", "GET", `tasks/${task}/files`);
await expect(403, "Alex", "DELETE", `attachments/${plan.id}`);
await expect(404, "Robin", "DELETE", `attachments/${plan.id}`);
assert.equal((await all("Robin")).attachments.length, 0);
// A file whose bytes never arrived, or that another person uploaded, gets no entry.
const { body: unsent } = await call("Kim", "POST", `tasks/${task}/uploads`, { type: "image/png", size: 5, hash });
await expect(409, "Kim", "POST", `tasks/${task}/attachments`, { id: (unsent as { id: string }).id, name: "never-sent.png" });
// On a computer, the client reads "no such file" as "no shared files here" and answers 501. The cloud answers 404.
await expect(501, "Sam", "POST", `tasks/${task}/attachments`, { id: plan.id, name: "taken.md" });
// Kim sends the ID of a file again for a task of another project. The file stays with its first task alone.
await expect(400, "Kim", "POST", `tasks/${elsewhere}/attachments`, { id: plan.id, name: "twice.md" });
await expect(200, "Kim", "POST", `tasks/${task}/attachments`, { id: plan.id, name: "colors.md" });
assert.equal((await all("Kim")).attachments.length, 2);
// A removed file is gone, also for an open link.
const opened = (await linksFor("Alex", task)).links[plan.id]!;
await expect(200, "Sam", "DELETE", `attachments/${plan.id}`);
assert.equal((await fetch(opened)).status, 404);
assert.deepEqual(Object.keys((await linksFor("Alex", task)).links), [photo.id]);
// A deleted task takes its files along.
const withFile = randomUUID();
await expect(200, "Kim", "POST", `projects/${project}/tasks`, { id: withFile, title: "With a file" });
const loose = await attach(appOf("Kim"), withFile, "loose.png", "image/png", PNG);
const looseLink = (await linksFor("Kim", withFile)).links[loose.id]!;
const photoLink = (await linksFor("Kim", task)).links[photo.id]!;
await expect(200, "Kim", "DELETE", `tasks/${withFile}`);
assert.equal((await fetch(looseLink)).status, 404);

// Who loses the access loses the project and the assignment, and can come back.
await expect(200, "Sam", "DELETE", member("Alex"));
assert.equal((await all("Sam")).tasks[0]?.assignee, null);
assert.ok(!(await all("Alex")).projects.some((p) => p.id === project));
await expect(404, "Alex", "PATCH", `tasks/${task}`, { status: "todo" });
await expect(200, "Sam", "PUT", member("Alex"), { canWrite: true });
await expect(200, "Alex", "PATCH", `tasks/${task}`, { status: "todo" });

// A deleted project leaves nothing behind.
await expect(200, "Sam", "DELETE", `projects/${project}`);
for (const table of ["projects", "project_statuses", "project_codes", "members", "tasks", "numbers", "parts", "comments", "texts", "attachments"] as const) {
  const left = await storeFor(callerOf("Sam")).list<{ id?: string; project_id?: string }>(table, {});
  assert.deepEqual(left.filter((row) => (row.project_id ?? row.id) === project), [], table);
}
assert.deepEqual(await storeFor(callerOf("Sam")).list("relations", {}), []);
for (const name of ["Sam", "Kim", "Alex"] as const) {
  assert.ok(!(await all(name)).projects.some((p) => p.id === project));
  await expect(404, name, "PATCH", `tasks/${task}`, { status: "todo" });
}
assert.equal((await fetch(photoLink)).status, 404, "a deleted project takes its files along");
console.log("Access checks passed");
