/** Who can read and change what, through the servers of the four people. The caller picks the cloud behind them. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newGroupId, type SharedDataCaller } from "@starkeep/app-client";
import { PERSON_HEADER, type Everything, type Texts } from "../src/shared";
import { Refusal } from "../src/entries";
import { storeFor } from "../src/server/store";
import { toSettle } from "../src/work";
import { ask, attach, idOf, PNG, type Name, type Server } from "./people";

export async function checkAccess(appOf: (name: Name) => Server, callerOf: (name: Name) => SharedDataCaller): Promise<void> {
  const call = (name: Name, method: string, path: string, body?: unknown) => ask(appOf(name), method, path, body);
  const all = async (name: Name): Promise<Everything> => {
    const { status, body } = await call(name, "GET", "all");
    assert.equal(status, 200, JSON.stringify(body));
    return body as Everything;
  };
  /** As the page opens: it reads, and has the server create and number what is missing. */
  const open = async (name: Name): Promise<Everything> => {
    const missing = toSettle(await all(name));
    if (missing) assert.equal((await call(name, "POST", "settle", missing)).status, 200);
    return all(name);
  };
  const textsOf = async (name: Name, id: string) => (await call(name, "GET", `${at(id)}/texts`)).body as Texts;
  async function expect(status: number, name: Name, method: string, path: string, body?: unknown) {
    const answer = await call(name, method, path, body);
    assert.equal(answer.status, status, `${name}: ${method} ${path} → ${answer.status} ${JSON.stringify(answer.body)}`);
  }

  const project = newGroupId();
  const task = randomUUID();
  const comment = randomUUID();
  /** Each task is in `project`, except the ones that this map names. */
  const otherProjectOf = new Map<string, string>();
  const projectOf = (id: string) => otherProjectOf.get(id) ?? project;
  const at = (id: string) => `projects/${projectOf(id)}/tasks/${id}`;
  const member = (name: Name) => `projects/${project}/members/${idOf(name)}`;

  // Everybody starts with one project, also when two windows load at the same moment.
  // Reading alone creates nothing.
  assert.deepEqual([(await all("Robin")).projects, (await all("Robin")).projects], [[], []]);
  const starts = await Promise.all([open("Robin"), open("Robin"), open("Robin")]);
  for (const name of ["Sam", "Kim", "Alex"] as const) await open(name);
  for (const start of [...starts, await all("Robin")]) {
    assert.deepEqual(start.projects.map((p) => [p.id, p.name, p.code]), [[starts[0].projects[0]!.id, "My tasks", "MT"]]);
  }

  // The happy path.
  await expect(200, "Sam", "POST", "projects", { id: project, name: "Kitchen" });
  await expect(200, "Sam", "PUT", member("Kim"), { canWrite: true });
  await expect(200, "Sam", "PUT", member("Alex"), { canWrite: false });
  await expect(200, "Sam", "POST", `projects/${project}/tasks`, { id: task, title: "Paint", assignee: idOf("Kim") });
  await expect(200, "Kim", "POST", `${at(task)}/comments`, { id: comment, text: "Green?" });
  await expect(200, "Kim", "PATCH", at(task), { status: "done" });
  for (const name of ["Sam", "Kim", "Alex"] as const) {
    const seen = await all(name);
    const found = seen.tasks.find((t) => t.id === task);
    assert.equal(found?.status, "done");
    assert.equal(found?.assignee, idOf("Kim"));
    assert.deepEqual(seen.comments.map((c) => [c.id, c.created_by]), [[comment, idOf("Kim")]]);
    assert.deepEqual((await textsOf(name, task)).comments, { [comment]: "Green?" });
  }

  // Notes and comments' texts stay out of the load of all tasks, and only readers of the project find them.
  await expect(200, "Kim", "PATCH", at(task), { notes: "Two coats of paint" });
  assert.ok(!JSON.stringify(await all("Sam")).includes("coats"));
  for (const name of ["Sam", "Kim", "Alex"] as const) {
    assert.equal((await textsOf(name, task)).notes, "Two coats of paint");
    assert.deepEqual((await call(name, "GET", "find?q=COATS%20green%20zebra")).body, {
      [project]: { [task]: { coats: "Two coats of paint", green: "Green?" } },
    });
  }
  assert.deepEqual((await call("Robin", "GET", "find?q=coats")).body, {});
  await expect(404, "Robin", "GET", `${at(task)}/texts`);
  await expect(403, "Alex", "PATCH", at(task), { notes: "No" });
  await expect(200, "Kim", "PATCH", at(task), { notes: null });
  assert.equal((await textsOf("Sam", task)).notes, null);

  // A page that shows Sam's tasks saves nothing once Kim signed in.
  for (const [shown, status] of [["Sam", 409], ["Kim", 200]] as const) {
    const res = await ask(appOf("Kim"), "PATCH", at(task), { title: "Paint" }, { [PERSON_HEADER]: idOf(shown) });
    assert.equal(res.status, status);
  }

  // A reader changes nothing.
  await expect(403, "Alex", "POST", `projects/${project}/tasks`, { id: randomUUID(), title: "No" });
  await expect(403, "Alex", "PATCH", at(task), { status: "todo" });
  await expect(403, "Alex", "DELETE", at(task));
  await expect(403, "Alex", "POST", `${at(task)}/comments`, { id: randomUUID(), text: "No" });
  await expect(403, "Alex", "DELETE", `projects/${project}/comments/${comment}`);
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
  await expect(404, "Robin", "PATCH", at(task), { title: "No" });
  await expect(404, "Robin", "DELETE", at(task));
  await expect(404, "Robin", "POST", `${at(task)}/comments`, { id: randomUUID(), text: "No" });
  await expect(404, "Robin", "DELETE", `projects/${project}/comments/${comment}`);
  // The author and the project's owner delete a comment, and another writer does not.
  const [bySam, byKim] = [randomUUID(), randomUUID()];
  await expect(200, "Sam", "POST", `${at(task)}/comments`, { id: bySam, text: "By Sam" });
  await expect(200, "Kim", "POST", `${at(task)}/comments`, { id: byKim, text: "By Kim" });
  await expect(403, "Kim", "DELETE", `projects/${project}/comments/${bySam}`);
  await expect(200, "Kim", "DELETE", `projects/${project}/comments/${byKim}`);
  await expect(200, "Sam", "DELETE", `projects/${project}/comments/${comment}`);
  // Starkeep keeps the rule also for a page that asks no server of Todo: nobody rewrites another person's comment.
  const rewrite = (name: Name) => storeFor(callerOf(name)).in(project).change("comments", { id: bySam }, { text: "Changed" });
  for (const name of ["Kim", "Alex"] as const) await assert.rejects(rewrite(name), (err: unknown) => err instanceof Refusal && err.status === 403);
  await expect(200, "Kim", "POST", `${at(task)}/comments`, { id: comment, text: "Again?" });
  await expect(200, "Kim", "POST", `${at(task)}/comments`, { id: randomUUID(), text: "Stays until the end" });
  // An assignee can read the project.
  await expect(400, "Sam", "PATCH", at(task), { assignee: idOf("Robin") });
  await expect(200, "Sam", "PATCH", at(task), { assignee: idOf("Alex") });
  // A task cannot move into another project.
  const kims = (await all("Kim")).projects.find((p) => p.name === "My tasks")!.id;
  await expect(200, "Kim", "PATCH", at(task), { project_id: kims });
  assert.equal((await all("Sam")).tasks[0]?.project_id, project);

  // A project starts with six statuses, and its owner alone changes them.
  const statuses = (await all("Kim")).projects.find((p) => p.id === project)!.statuses;
  assert.deepEqual(statuses.list.map((s) => s.name), ["Backlog", "Blocked", "Todo", "In Progress", "In Review", "Done"]);
  const own = { ...statuses, list: [{ id: "waiting", name: "Waiting", done: false }, ...statuses.list] };
  await expect(400, "Kim", "PATCH", at(task), { status: "waiting" });
  await expect(403, "Kim", "PUT", `projects/${project}/statuses`, own);
  await expect(404, "Robin", "PUT", `projects/${project}/statuses`, own);
  await expect(200, "Sam", "PUT", `projects/${project}/statuses`, own);
  await expect(200, "Kim", "PATCH", at(task), { status: "waiting" });
  await expect(400, "Sam", "PUT", `projects/${project}/statuses`, statuses);
  await expect(400, "Sam", "PUT", `projects/${project}/statuses`, { ...own, start: "done" });
  await expect(400, "Sam", "PUT", `projects/${project}/statuses`, { ...own, list: own.list.filter((s) => !s.done) });
  await expect(200, "Kim", "PATCH", at(task), { status: "done" });
  await expect(200, "Sam", "PUT", `projects/${project}/statuses`, statuses);

  // A task is a part of one other task of the same project, and never of itself.
  const [part, partOfPart, elsewhere] = [randomUUID(), randomUUID(), randomUUID()];
  await expect(200, "Kim", "POST", `projects/${project}/tasks`, { id: part, title: "Buy paint", parent_id: task });
  await expect(200, "Kim", "POST", `projects/${project}/tasks`, { id: partOfPart, title: "Pick a color", parent_id: part });
  await expect(400, "Kim", "PATCH", at(task), { parent_id: task });
  await expect(400, "Kim", "PATCH", at(task), { parent_id: partOfPart });
  otherProjectOf.set(elsewhere, kims);
  await expect(200, "Kim", "POST", `projects/${kims}/tasks`, { id: elsewhere, title: "Kim's own" });
  await expect(400, "Kim", "PATCH", at(part), { parent_id: elsewhere });
  await expect(403, "Alex", "PATCH", at(part), { parent_id: null });
  await expect(404, "Robin", "PATCH", at(part), { parent_id: null });

  // Related tasks may belong to two projects, and only people who read both see the relation.
  const relate = (one: string, other: string) => `${at(one)}/relations/${projectOf(other)}/${other}`;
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
  await expect(200, "Kim", "DELETE", at(part));
  const afterDelete = await all("Kim");
  assert.equal(afterDelete.tasks.find((t) => t.id === partOfPart)?.parent_id, null);
  assert.equal(afterDelete.relations.length, 1);
  await expect(200, "Kim", "DELETE", at(partOfPart));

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
  // A task that arrives without the server gets its number when the page of a person who can write asks.
  // Two people who ask at once see the same number. Reading gives none, and a person who can only read asks for none.
  const late = randomUUID();
  await storeFor(callerOf("Kim")).in(project).add("tasks", { id: late, title: "Late", status: "todo", assignee: null, created_at: new Date().toISOString() });
  const lateFor = async (name: Name) => (await all(name)).tasks.find((t) => t.id === late)?.number;
  assert.equal(toSettle(await all("Alex"))?.tasks[project], undefined);
  const asked = { tasks: { [project]: [late] } };
  assert.deepEqual(await call("Alex", "POST", "settle", asked), { status: 200, body: { changed: false, numbers: { [project]: {} } } });
  assert.deepEqual(await call("Robin", "POST", "settle", asked), { status: 200, body: { changed: false, numbers: { [project]: {} } } });
  assert.deepEqual([await lateFor("Sam"), await lateFor("Kim")], [null, null]);
  const top = Math.max(...(numbers as number[]));
  const answers = await Promise.all((["Sam", "Kim"] as const).map((name) => call(name, "POST", "settle", asked)));
  for (const { body } of answers) assert.deepEqual(body, { changed: false, numbers: { [project]: { [late]: top + 1 } } });
  for (const id of ["groups", "set-everyone", "set-"]) await expect(400, "Sam", "POST", "settle", { tasks: { [id]: [late] } });
  assert.equal((await seenBy("Alex")).tasks.find((t) => t.id === late)?.number, top + 1);
  // A number does not come back after its task is gone.
  await expect(200, "Kim", "DELETE", at(late));
  const next = randomUUID();
  await expect(200, "Kim", "POST", `projects/${project}/tasks`, { id: next, title: "Next" });
  assert.equal((await seenBy("Kim")).tasks.find((t) => t.id === next)?.number, top + 2);
  for (const id of [...together, next]) await expect(200, "Kim", "DELETE", at(id));
  // Only the owner changes the code, and a new name of the project keeps it.
  await expect(403, "Kim", "PUT", `projects/${project}/code`, { code: "NO" });
  await expect(404, "Robin", "PUT", `projects/${project}/code`, { code: "NO" });
  for (const code of ["", "A-B", "1A", "TOOLONG"]) await expect(400, "Sam", "PUT", `projects/${project}/code`, { code });
  // Two projects of one owner never have the same code.
  const second = newGroupId();
  await expect(200, "Sam", "POST", "projects", { id: second, name: "Kitten" });
  assert.equal((await all("Sam")).projects.find((p) => p.id === second)?.code, "KIT2");
  await expect(400, "Sam", "PUT", `projects/${second}/code`, { code: "kit" });
  await expect(200, "Sam", "DELETE", `projects/${second}`);
  await expect(200, "Sam", "PUT", `projects/${project}/code`, { code: "cook" });
  await expect(200, "Sam", "PATCH", `projects/${project}`, { name: "Kitchen and hall" });
  assert.equal((await seenBy("Alex")).code, "COOK");

  // Files: a writer adds and removes them, a reader opens them, and nobody else learns of them.
  const linksFor = async (name: Name, id: string) => (await call(name, "GET", `${at(id)}/files`)).body as { links: Record<string, string> };
  const note = Buffer.from("# Colors\n\nGreen");
  const plan = await attach(appOf("Kim"), project, task, "colors.md", "text/markdown", note);
  const photo = await attach(appOf("Sam"), project, task, "wall.png", "image/png", PNG);
  assert.deepEqual([plan.status, photo.status], [200, 200]);
  for (const name of ["Sam", "Kim", "Alex"] as const) {
    assert.deepEqual((await all(name)).attachments.map((a) => [a.name, a.type, a.size]), [["colors.md", "text/markdown", note.length], ["wall.png", "image/png", PNG.length]]);
    const { links } = await linksFor(name, task);
    assert.equal(await (await fetch(links[plan.id]!)).text(), note.toString());
    assert.equal((await fetch(links[photo.id]!)).headers.get("content-type"), "image/png");
  }
  const hash = "0".repeat(64);
  assert.equal((await attach(appOf("Alex"), project, task, "no.png", "image/png", PNG)).status, 403);
  assert.equal((await attach(appOf("Robin"), project, task, "no.png", "image/png", PNG)).status, 404);
  assert.equal((await attach(appOf("Kim"), project, task, "no.svg", "image/svg+xml", PNG)).status, 400);
  await expect(400, "Kim", "POST", `${at(task)}/uploads`, { type: "image/png", size: 26 * 1024 * 1024, hash });
  await expect(400, "Kim", "POST", `${at(task)}/uploads`, { type: "image/png", size: 0, hash });
  await expect(404, "Robin", "GET", `${at(task)}/files`);
  await expect(403, "Alex", "DELETE", `projects/${project}/attachments/${plan.id}`);
  await expect(404, "Robin", "DELETE", `projects/${project}/attachments/${plan.id}`);
  assert.equal((await all("Robin")).attachments.length, 0);
  // A file whose bytes never arrived, or that another person uploaded, gets no entry.
  const { body: unsent } = await call("Kim", "POST", `${at(task)}/uploads`, { type: "image/png", size: 5, hash });
  await expect(409, "Kim", "POST", `${at(task)}/attachments`, { id: (unsent as { id: string }).id, name: "never-sent.png" });
  // Sam cannot name a file that Kim has uploaded and not attached yet.
  const { body: kimsUpload } = await call("Kim", "POST", `${at(task)}/uploads`, { type: "image/png", size: 5, hash });
  await expect(404, "Sam", "POST", `${at(task)}/attachments`, { id: (kimsUpload as { id: string }).id, name: "taken.png" });
  // Kim sends the ID of a file again. Another task of the project does not get it, and another project has no such file.
  const beside = randomUUID();
  await expect(200, "Kim", "POST", `projects/${project}/tasks`, { id: beside, title: "Beside" });
  await expect(400, "Kim", "POST", `${at(beside)}/attachments`, { id: plan.id, name: "twice.md" });
  await expect(200, "Kim", "DELETE", at(beside));
  await expect(404, "Kim", "POST", `${at(elsewhere)}/attachments`, { id: plan.id, name: "twice.md" });
  await expect(200, "Kim", "POST", `${at(task)}/attachments`, { id: plan.id, name: "colors.md" });
  assert.equal((await all("Kim")).attachments.length, 2);
  // A removed file is gone, also for an open link.
  const opened = (await linksFor("Alex", task)).links[plan.id]!;
  await expect(200, "Sam", "DELETE", `projects/${project}/attachments/${plan.id}`);
  assert.equal((await fetch(opened)).status, 404);
  assert.deepEqual(Object.keys((await linksFor("Alex", task)).links), [photo.id]);
  // A deleted task takes its files along.
  const withFile = randomUUID();
  await expect(200, "Kim", "POST", `projects/${project}/tasks`, { id: withFile, title: "With a file" });
  const loose = await attach(appOf("Kim"), project, withFile, "loose.png", "image/png", PNG);
  const looseLink = (await linksFor("Kim", withFile)).links[loose.id]!;
  const photoLink = (await linksFor("Kim", task)).links[photo.id]!;
  await expect(200, "Kim", "DELETE", at(withFile));
  assert.equal((await fetch(looseLink)).status, 404);

  // Every address about a project, with the right that it needs.
  const [other, third] = [randomUUID(), randomUUID()];
  for (const id of [other, third]) await expect(200, "Sam", "POST", `projects/${project}/tasks`, { id, title: "Other" });
  await expect(200, "Sam", "PUT", relate(task, other));
  const said = randomUUID();
  await expect(200, "Sam", "POST", `${at(task)}/comments`, { id: said, text: "Said" });
  type Right = "read" | "write" | "owner";
  const addressesOf = (id: string): [Right, string, string, unknown?][] => {
    const [root, one] = [`projects/${id}`, `projects/${id}/tasks/${task}`];
    return [
      ["owner", "PATCH", root, { name: "No" }],
      ["owner", "PUT", `${root}/code`, { code: "NO" }],
      ["owner", "PUT", `${root}/statuses`, statuses],
      ["owner", "PUT", `${root}/members/${idOf("Robin")}`, { canWrite: true }],
      ["owner", "DELETE", `${root}/members/${idOf("Kim")}`],
      ["owner", "DELETE", root],
      ["write", "POST", `${root}/tasks`, { id: randomUUID(), title: "No" }],
      ["write", "PATCH", one, { title: "No", notes: "No", status: "todo", assignee: null, parent_id: null }],
      ["write", "DELETE", one],
      ["read", "GET", `${one}/texts`],
      ["write", "PUT", `${one}/relations/${id}/${third}`],
      ["write", "DELETE", `${one}/relations/${id}/${other}`],
      ["write", "POST", `${one}/comments`, { id: randomUUID(), text: "No" }],
      ["write", "DELETE", `${root}/comments/${said}`],
      ["write", "POST", `${one}/uploads`, { type: "image/png", size: 5, hash }],
      ["write", "POST", `${one}/attachments`, { id: randomUUID(), name: "no.png" }],
      ["read", "GET", `${one}/files`],
      ["write", "DELETE", `${root}/attachments/${photo.id}`],
    ];
  };
  const sams = newGroupId();
  await expect(200, "Sam", "POST", "projects", { id: sams, name: "Garden" });
  const unchanged = await all("Sam");
  for (const [right, ...address] of addressesOf(project)) {
    await expect(404, "Robin", ...address);
    await expect(right === "read" ? 200 : 403, "Alex", ...address);
    if (right === "owner") await expect(403, "Kim", ...address);
  }
  // An ID that stands for all projects or for all users names no project, and neither does a project without the task.
  for (const id of ["groups", "set-everyone", "set-"]) {
    for (const [, ...address] of addressesOf(id)) await expect(404, "Sam", ...address);
  }
  for (const [, method, path, body] of addressesOf(sams).filter(([, method, path]) => path.includes(task) && method !== "DELETE")) {
    if (!path.endsWith("/files")) await expect(404, "Sam", method, path, body);
  }
  // A comment that is not there counts as deleted, and the one of the other project stays.
  await expect(200, "Sam", "DELETE", `projects/${sams}/comments/${said}`);
  await expect(404, "Sam", "DELETE", `projects/${sams}/attachments/${photo.id}`);
  assert.deepEqual(await all("Sam"), unchanged);
  assert.deepEqual((await textsOf("Sam", task)).notes, null);

  // A key is unique only inside its project. A task with the ID of another one takes no change
  // and no comment of it, and the page shows the task of the person's own project.
  await storeFor(callerOf("Kim")).in(kims).add("tasks", { id: task, title: "Copy", status: "todo", created_at: new Date(0).toISOString() });
  await expect(200, "Kim", "POST", `projects/${kims}/tasks/${task}/comments`, { id: randomUUID(), text: "On the copy" });
  await expect(200, "Sam", "PUT", `projects/${sams}/members/${idOf("Kim")}`, { canWrite: true });
  await expect(200, "Kim", "PUT", `projects/${kims}/members/${idOf("Sam")}`, { canWrite: false });
  const withCopy = await all("Sam");
  assert.deepEqual(withCopy.tasks.filter((t) => t.id === task).map((t) => [t.project_id, t.title]), [[project, "Paint"]]);
  assert.deepEqual(withCopy.comments, unchanged.comments);
  await expect(200, "Kim", "DELETE", `projects/${kims}/tasks/${task}`);
  assert.deepEqual((await all("Sam")).comments, unchanged.comments);

  // Who can only read the project that holds a relation cannot remove it, and learns why.
  await expect(200, "Kim", "PUT", relate(elsewhere, other));
  const keeper = (await all("Sam")).relations.find(({ a, b }) => [a, b].includes(elsewhere))?.project;
  assert.equal(keeper, kims, "the page learns which project keeps the relation");
  assert.equal((await all("Sam")).relations.length, unchanged.relations.length + 1);
  await expect(200, "Sam", "PUT", relate(other, elsewhere));
  assert.deepEqual(await call("Sam", "DELETE", relate(other, elsewhere)), {
    status: 403,
    body: { error: "You can only read the project that holds this relation" },
  });
  await expect(200, "Kim", "DELETE", relate(other, elsewhere));
  assert.equal((await all("Sam")).relations.length, unchanged.relations.length);
  await expect(200, "Kim", "DELETE", `projects/${kims}/members/${idOf("Sam")}`);

  // Who loses the access loses the project and the assignment, and can come back.
  await expect(200, "Sam", "DELETE", member("Alex"));
  assert.equal((await all("Sam")).tasks[0]?.assignee, null);
  assert.ok(!(await all("Alex")).projects.some((p) => p.id === project));
  for (const [, ...address] of addressesOf(project)) await expect(404, "Alex", ...address);
  await expect(200, "Sam", "PUT", member("Alex"), { canWrite: true });
  await expect(200, "Alex", "PATCH", at(task), { status: "todo" });

  // Nobody reaches a deleted project, and its ID does not come back.
  await expect(403, "Kim", "DELETE", `projects/${project}`);
  assert.equal((await fetch(photoLink)).status, 200, "a refused deletion takes no file");
  await expect(200, "Sam", "DELETE", `projects/${project}`);
  await expect(409, "Sam", "POST", "projects", { id: project, name: "Kitchen" });
  for (const name of ["Sam", "Kim", "Alex"] as const) {
    assert.ok(!(await all(name)).projects.some((p) => p.id === project));
    for (const [, ...address] of addressesOf(project)) await expect(404, name, ...address);
  }
  assert.equal((await fetch(photoLink)).status, 404, "a deleted project takes its files along");

  // A project whose creation stopped halfway shows under a placeholder, and its owner can name it.
  const half = newGroupId();
  await storeFor(callerOf("Robin")).createProject(half);
  const named = async () => (await all("Robin")).projects.find((p) => p.id === half)?.name;
  assert.equal(await named(), "New project");
  assert.equal((await open("Robin")).projects.find((p) => p.id === half)?.unfinished, false);
  assert.equal(await named(), "New project");
  await expect(200, "Robin", "PATCH", `projects/${half}`, { name: "Shed" });
  assert.equal(await named(), "Shed");
  await expect(200, "Robin", "DELETE", `projects/${half}`);

  // Who deletes the first project does not get it back.
  await expect(200, "Robin", "DELETE", `projects/${starts[0].projects[0]!.id}`);
  assert.deepEqual((await open("Robin")).projects, []);
}

/**
 * Who reaches the files of a project, when Todo's server asks for them without a look at the entries. No check
 * of Todo takes part, so a failure here is one of the cloud.
 */
export async function checkFiles(appOf: (name: Name) => Server, callerOf: (name: Name) => SharedDataCaller): Promise<void> {
  const send = async (name: Name, method: string, path: string, body?: unknown) => {
    const answer = await ask(appOf(name), method, path, body);
    assert.equal(answer.status, 200, `${name}: ${method} ${path} → ${answer.status} ${JSON.stringify(answer.body)}`);
  };
  const [project, kims] = [newGroupId(), newGroupId()];
  const [task, kimsTask] = [randomUUID(), randomUUID()];
  await send("Sam", "POST", "projects", { id: project, name: "Plans" });
  await send("Kim", "POST", "projects", { id: kims, name: "Kim's" });
  await send("Sam", "POST", `projects/${project}/tasks`, { id: task, title: "Draw" });
  await send("Kim", "POST", `projects/${kims}/tasks`, { id: kimsTask, title: "Draw" });
  const person = (name: Name) => `projects/${project}/members/${idOf(name)}`;
  await send("Sam", "PUT", person("Kim"), { canWrite: true });
  await send("Sam", "PUT", person("Alex"), { canWrite: false });
  const { id, status } = await attach(appOf("Kim"), project, task, "plan.png", "image/png", PNG);
  assert.equal(status, 200);

  const filesOf = (name: Name, place = project) => storeFor(callerOf(name)).in(place);
  const linksOf = (name: Name, place?: string): Promise<Record<string, string>> => filesOf(name, place).linksOf([{ id, name: "plan.png" }]);
  const isRefused = (wanted: number, work: Promise<unknown>) =>
    assert.rejects(work, (err: unknown) => err instanceof Refusal && err.status === wanted);
  const upload = { mimeType: "image/png", sizeBytes: 5, contentHash: "0".repeat(64) };
  for (const name of ["Sam", "Kim", "Alex"] as const) {
    assert.equal((await fetch((await linksOf(name))[id]!)).status, 200, name);
  }
  // A person who can only read opens the file, and adds and removes none.
  await isRefused(403, filesOf("Alex").startFile(upload));
  await isRefused(403, filesOf("Alex").keepFile(id));
  await isRefused(403, filesOf("Alex").removeFile(id));
  // A stranger learns nothing about it.
  const strange = async (name: Name) => {
    await isRefused(404, linksOf(name));
    await isRefused(404, filesOf(name).startFile(upload));
    await isRefused(404, filesOf(name).keepFile(id));
    await isRefused(404, filesOf(name).removeFile(id));
  };
  await strange("Robin");
  // Who loses the access loses the file, also an own one, and cannot reach it through another project.
  await send("Sam", "DELETE", person("Kim"));
  await strange("Kim");
  assert.deepEqual(await linksOf("Kim", kims), {});
  const again = await ask(appOf("Kim"), "POST", `projects/${kims}/tasks/${kimsTask}/attachments`, { id, name: "plan.png" });
  assert.equal(again.status, 404);
  await filesOf("Kim", kims).removeFile(id);
  const link = (await linksOf("Sam"))[id]!;
  assert.equal((await fetch(link)).status, 200);
  // The files go with the project, and no link opens them any more.
  await send("Sam", "DELETE", `projects/${project}`);
  for (const name of ["Sam", "Alex"] as const) await strange(name);
  assert.notEqual((await fetch(link)).status, 200);
  await send("Kim", "DELETE", `projects/${kims}`);
}
