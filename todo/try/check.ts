/** Checks who can read and change what, through the servers of the four people. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Everything } from "../src/shared";
import { storeFor } from "../src/server/store";
import { ask, callerOf, idOf, startPeople, type Name } from "./people";

const appOf = startPeople(() => "");
const call = (name: Name, method: string, path: string, body?: unknown) => ask(appOf(name), method, path, body);
const all = async (name: Name): Promise<Everything> => {
  const { status, body } = await call(name, "GET", "all");
  assert.equal(status, 200, JSON.stringify(body));
  return body as Everything;
};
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
  assert.deepEqual(seen.comments.map((c) => [c.text, c.created_by]), [["Green?", idOf("Kim")]]);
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

// Who loses the access loses the project and the assignment, and can come back.
await expect(200, "Sam", "DELETE", member("Alex"));
assert.equal((await all("Sam")).tasks[0]?.assignee, null);
assert.ok(!(await all("Alex")).projects.some((p) => p.id === project));
await expect(404, "Alex", "PATCH", `tasks/${task}`, { status: "todo" });
await expect(200, "Sam", "PUT", member("Alex"), { canWrite: true });
await expect(200, "Alex", "PATCH", `tasks/${task}`, { status: "todo" });

// A deleted project leaves nothing behind.
await expect(200, "Sam", "DELETE", `projects/${project}`);
for (const table of ["projects", "members", "tasks", "comments"] as const) {
  const left = await storeFor(callerOf("Sam")).list<{ id?: string; project_id?: string }>(table, {});
  assert.deepEqual(left.filter((row) => (row.project_id ?? row.id) === project), [], table);
}
for (const name of ["Sam", "Kim", "Alex"] as const) {
  assert.ok(!(await all(name)).projects.some((p) => p.id === project));
  await expect(404, name, "PATCH", `tasks/${task}`, { status: "todo" });
}
console.log("Access checks passed");
