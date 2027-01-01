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

  const team = newGroupId();
  const task = randomUUID();
  const comment = randomUUID();
  /** Each task is in `team`, except the ones that this map names. */
  const otherTeamOf = new Map<string, string>();
  const teamOf = (id: string) => otherTeamOf.get(id) ?? team;
  const at = (id: string) => `teams/${teamOf(id)}/tasks/${id}`;
  const member = (name: Name) => `teams/${team}/members/${idOf(name)}`;

  // Everybody starts with one team, also when two windows load at the same moment.
  // Reading alone creates nothing.
  assert.deepEqual([(await all("Robin")).teams, (await all("Robin")).teams], [[], []]);
  const starts = await Promise.all([open("Robin"), open("Robin"), open("Robin")]);
  for (const name of ["Sam", "Kim", "Alex"] as const) await open(name);
  for (const start of [...starts, await all("Robin")]) {
    assert.deepEqual(start.teams.map((p) => [p.id, p.name, p.code]), [[starts[0].teams[0]!.id, "My tasks", "MT"]]);
  }

  // The happy path.
  await expect(200, "Sam", "POST", "teams", { id: team, name: "Kitchen" });
  await expect(200, "Sam", "PUT", member("Kim"), { canWrite: true });
  await expect(200, "Sam", "PUT", member("Alex"), { canWrite: false });
  await expect(200, "Sam", "POST", `teams/${team}/tasks`, { id: task, title: "Paint", assignee: idOf("Kim") });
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

  // Notes and comments' texts stay out of the load of all tasks, and only readers of the team find them.
  await expect(200, "Kim", "PATCH", at(task), { notes: "Two coats of paint" });
  assert.ok(!JSON.stringify(await all("Sam")).includes("coats"));
  for (const name of ["Sam", "Kim", "Alex"] as const) {
    assert.equal((await textsOf(name, task)).notes, "Two coats of paint");
    assert.deepEqual((await call(name, "GET", "find?q=COATS%20green%20zebra")).body, {
      [team]: { [task]: { coats: "Two coats of paint", green: "Green?" } },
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
  await expect(403, "Alex", "POST", `teams/${team}/tasks`, { id: randomUUID(), title: "No" });
  await expect(403, "Alex", "PATCH", at(task), { status: "todo" });
  await expect(403, "Alex", "DELETE", at(task));
  await expect(403, "Alex", "POST", `${at(task)}/comments`, { id: randomUUID(), text: "No" });
  await expect(403, "Alex", "DELETE", `teams/${team}/comments/${comment}`);
  // Only the owner changes the team and its people.
  for (const name of ["Kim", "Alex"] as const) {
    await expect(403, name, "PATCH", `teams/${team}`, { name: "No" });
    await expect(403, name, "DELETE", `teams/${team}`);
    await expect(403, name, "PUT", member("Robin"), { canWrite: true });
    await expect(403, name, "DELETE", member("Kim"));
  }
  // Somebody else learns nothing about the team.
  const robin = await all("Robin");
  assert.ok(!JSON.stringify(robin).includes(team) && robin.tasks.length === 0 && robin.comments.length === 0);
  await expect(404, "Robin", "PATCH", `teams/${team}`, { name: "No" });
  await expect(404, "Robin", "DELETE", `teams/${team}`);
  await expect(404, "Robin", "PUT", member("Robin"), { canWrite: true });
  await expect(404, "Robin", "DELETE", member("Kim"));
  await expect(404, "Robin", "POST", `teams/${team}/tasks`, { id: randomUUID(), title: "No" });
  await expect(404, "Robin", "PATCH", at(task), { title: "No" });
  await expect(404, "Robin", "DELETE", at(task));
  await expect(404, "Robin", "POST", `${at(task)}/comments`, { id: randomUUID(), text: "No" });
  await expect(404, "Robin", "DELETE", `teams/${team}/comments/${comment}`);
  // The author and the team's owner delete a comment, and another writer does not.
  const [bySam, byKim] = [randomUUID(), randomUUID()];
  await expect(200, "Sam", "POST", `${at(task)}/comments`, { id: bySam, text: "By Sam" });
  await expect(200, "Kim", "POST", `${at(task)}/comments`, { id: byKim, text: "By Kim" });
  await expect(403, "Kim", "DELETE", `teams/${team}/comments/${bySam}`);
  await expect(200, "Kim", "DELETE", `teams/${team}/comments/${byKim}`);
  await expect(200, "Sam", "DELETE", `teams/${team}/comments/${comment}`);
  // Starkeep keeps the rule also for a page that asks no server of Todo: nobody rewrites another person's comment.
  const rewrite = (name: Name) => storeFor(callerOf(name)).in(team).change("comments", { id: bySam }, { text: "Changed" });
  for (const name of ["Kim", "Alex"] as const) await assert.rejects(rewrite(name), (err: unknown) => err instanceof Refusal && err.status === 403);
  await expect(200, "Kim", "POST", `${at(task)}/comments`, { id: comment, text: "Again?" });
  await expect(200, "Kim", "POST", `${at(task)}/comments`, { id: randomUUID(), text: "Stays until the end" });
  // An assignee can read the team.
  await expect(400, "Sam", "PATCH", at(task), { assignee: idOf("Robin") });
  await expect(200, "Sam", "PATCH", at(task), { assignee: idOf("Alex") });
  // A task cannot move into another team.
  const kims = (await all("Kim")).teams.find((p) => p.name === "My tasks")!.id;
  await expect(200, "Kim", "PATCH", at(task), { team_id: kims });
  assert.equal((await all("Sam")).tasks[0]?.team_id, team);

  // A project collects tasks of one team. Everybody who can write in the team changes it, and a task without one stays as it is.
  const [trip, kimsTrip] = [randomUUID(), randomUUID()];
  await expect(200, "Kim", "POST", `teams/${team}/projects`, { id: trip, name: "Trip" });
  await expect(200, "Kim", "POST", `teams/${kims}/projects`, { id: kimsTrip, name: "Kim's trip" });
  await expect(200, "Kim", "PATCH", at(task), { project_id: trip });
  await expect(400, "Kim", "PATCH", at(task), { project_id: kimsTrip });
  await expect(400, "Kim", "POST", `teams/${team}/tasks`, { id: randomUUID(), title: "No", project_id: kimsTrip });
  await expect(400, "Sam", "POST", `teams/${team}/projects`, { id: randomUUID(), name: " " });
  await expect(200, "Sam", "PATCH", `teams/${team}/projects/${trip}`, { name: "Trip to Rome" });
  await expect(404, "Sam", "PATCH", `teams/${team}/projects/${kimsTrip}`, { name: "No" });
  for (const name of ["Sam", "Kim", "Alex"] as const) {
    const seen = await all(name);
    assert.deepEqual(seen.projects.filter((p) => p.team_id === team), [{ id: trip, team_id: team, name: "Trip to Rome" }]);
    assert.equal(seen.projects.some((p) => p.id === kimsTrip), name === "Kim");
    assert.equal(seen.tasks.find((t) => t.id === task)?.project_id, trip);
  }
  assert.deepEqual((await all("Robin")).projects, []);
  await expect(200, "Sam", "DELETE", `teams/${team}/projects/${trip}`);
  assert.deepEqual((await all("Alex")).tasks.map((t) => [t.id, t.project_id]), [[task, null]]);
  await expect(400, "Kim", "PATCH", at(task), { project_id: trip });

  // A team starts with six statuses, and its owner alone changes them.
  const statuses = (await all("Kim")).teams.find((p) => p.id === team)!.statuses;
  assert.deepEqual(statuses.list.map((s) => s.name), ["Backlog", "Blocked", "Todo", "In Progress", "In Review", "Done"]);
  const own = { ...statuses, list: [{ id: "waiting", name: "Waiting", done: false }, ...statuses.list] };
  await expect(400, "Kim", "PATCH", at(task), { status: "waiting" });
  await expect(403, "Kim", "PUT", `teams/${team}/statuses`, own);
  await expect(404, "Robin", "PUT", `teams/${team}/statuses`, own);
  await expect(200, "Sam", "PUT", `teams/${team}/statuses`, own);
  await expect(200, "Kim", "PATCH", at(task), { status: "waiting" });
  await expect(400, "Sam", "PUT", `teams/${team}/statuses`, statuses);
  await expect(400, "Sam", "PUT", `teams/${team}/statuses`, { ...own, start: "done" });
  await expect(400, "Sam", "PUT", `teams/${team}/statuses`, { ...own, list: own.list.filter((s) => !s.done) });
  await expect(200, "Kim", "PATCH", at(task), { status: "done" });
  await expect(200, "Sam", "PUT", `teams/${team}/statuses`, statuses);

  // A task is a part of one other task of the same team, and never of itself.
  const [part, partOfPart, elsewhere] = [randomUUID(), randomUUID(), randomUUID()];
  await expect(200, "Kim", "POST", `teams/${team}/tasks`, { id: part, title: "Buy paint", parent_id: task });
  await expect(200, "Kim", "POST", `teams/${team}/tasks`, { id: partOfPart, title: "Pick a color", parent_id: part });
  await expect(400, "Kim", "PATCH", at(task), { parent_id: task });
  await expect(400, "Kim", "PATCH", at(task), { parent_id: partOfPart });
  otherTeamOf.set(elsewhere, kims);
  await expect(200, "Kim", "POST", `teams/${kims}/tasks`, { id: elsewhere, title: "Kim's own" });
  await expect(400, "Kim", "PATCH", at(part), { parent_id: elsewhere });
  await expect(403, "Alex", "PATCH", at(part), { parent_id: null });
  await expect(404, "Robin", "PATCH", at(part), { parent_id: null });

  // Related tasks may belong to two teams, and only people who read both see the relation.
  const relate = (one: string, other: string) => `${at(one)}/relations/${teamOf(other)}/${other}`;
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

  // The cloud numbers the tasks of a team from 1. Two people who add at once never get one number twice.
  const seenBy = async (name: Name) => {
    const seen = await all(name);
    return { code: seen.teams.find((p) => p.id === team)!.code, tasks: seen.tasks.filter((t) => t.team_id === team) };
  };
  const numbersOf = async (name: Name) => (await seenBy(name)).tasks.map((t) => t.number);
  assert.equal((await seenBy("Sam")).code, "KIT");
  assert.deepEqual(await numbersOf("Sam"), [1]);
  const together = Array.from({ length: 8 }, () => randomUUID());
  await Promise.all(together.map((id, i) =>
    expect(200, i % 2 ? "Sam" : "Kim", "POST", `teams/${team}/tasks`, { id, title: `At once ${i}` })));
  const numbers = await numbersOf("Kim");
  assert.equal(new Set(numbers).size, 9);
  assert.ok(numbers.every((n) => typeof n === "number"));
  assert.deepEqual(await numbersOf("Alex"), numbers);
  // A task that arrives without the server gets its number when the page of a person who can write asks.
  // Two people who ask at once see the same number. Reading gives none, and a person who can only read asks for none.
  const late = randomUUID();
  await storeFor(callerOf("Kim")).in(team).add("tasks", { id: late, title: "Late", status: "todo", assignee: null, created_at: new Date().toISOString() });
  const lateFor = async (name: Name) => (await all(name)).tasks.find((t) => t.id === late)?.number;
  assert.equal(toSettle(await all("Alex"))?.tasks[team], undefined);
  const asked = { tasks: { [team]: [late] } };
  assert.deepEqual(await call("Alex", "POST", "settle", asked), { status: 200, body: { changed: false, numbers: { [team]: {} } } });
  assert.deepEqual(await call("Robin", "POST", "settle", asked), { status: 200, body: { changed: false, numbers: { [team]: {} } } });
  assert.deepEqual([await lateFor("Sam"), await lateFor("Kim")], [null, null]);
  const top = Math.max(...(numbers as number[]));
  const answers = await Promise.all((["Sam", "Kim"] as const).map((name) => call(name, "POST", "settle", asked)));
  for (const { body } of answers) assert.deepEqual(body, { changed: false, numbers: { [team]: { [late]: top + 1 } } });
  for (const id of ["groups", "set-everyone", "set-"]) await expect(400, "Sam", "POST", "settle", { tasks: { [id]: [late] } });
  assert.equal((await seenBy("Alex")).tasks.find((t) => t.id === late)?.number, top + 1);
  // A number does not come back after its task is gone.
  await expect(200, "Kim", "DELETE", at(late));
  const next = randomUUID();
  await expect(200, "Kim", "POST", `teams/${team}/tasks`, { id: next, title: "Next" });
  assert.equal((await seenBy("Kim")).tasks.find((t) => t.id === next)?.number, top + 2);
  for (const id of [...together, next]) await expect(200, "Kim", "DELETE", at(id));
  // Only the owner changes the code, and a new name of the team keeps it.
  await expect(403, "Kim", "PUT", `teams/${team}/code`, { code: "NO" });
  await expect(404, "Robin", "PUT", `teams/${team}/code`, { code: "NO" });
  for (const code of ["", "A-B", "1A", "TOOLONG"]) await expect(400, "Sam", "PUT", `teams/${team}/code`, { code });
  // Two teams of one owner never have the same code.
  const second = newGroupId();
  await expect(200, "Sam", "POST", "teams", { id: second, name: "Kitten" });
  assert.equal((await all("Sam")).teams.find((p) => p.id === second)?.code, "KIT2");
  await expect(400, "Sam", "PUT", `teams/${second}/code`, { code: "kit" });
  await expect(200, "Sam", "DELETE", `teams/${second}`);
  await expect(200, "Sam", "PUT", `teams/${team}/code`, { code: "cook" });
  await expect(200, "Sam", "PATCH", `teams/${team}`, { name: "Kitchen and hall" });
  assert.equal((await seenBy("Alex")).code, "COOK");

  // Files: a writer adds and removes them, a reader opens them, and nobody else learns of them.
  const linksFor = async (name: Name, id: string) => (await call(name, "GET", `${at(id)}/files`)).body as { links: Record<string, string> };
  const note = Buffer.from("# Colors\n\nGreen");
  const plan = await attach(appOf("Kim"), team, task, "colors.md", "text/markdown", note);
  const photo = await attach(appOf("Sam"), team, task, "wall.png", "image/png", PNG);
  assert.deepEqual([plan.status, photo.status], [200, 200]);
  for (const name of ["Sam", "Kim", "Alex"] as const) {
    assert.deepEqual((await all(name)).attachments.map((a) => [a.name, a.type, a.size]), [["colors.md", "text/markdown", note.length], ["wall.png", "image/png", PNG.length]]);
    const { links } = await linksFor(name, task);
    assert.equal(await (await fetch(links[plan.id]!)).text(), note.toString());
    assert.equal((await fetch(links[photo.id]!)).headers.get("content-type"), "image/png");
  }
  const hash = "0".repeat(64);
  assert.equal((await attach(appOf("Alex"), team, task, "no.png", "image/png", PNG)).status, 403);
  assert.equal((await attach(appOf("Robin"), team, task, "no.png", "image/png", PNG)).status, 404);
  assert.equal((await attach(appOf("Kim"), team, task, "no.svg", "image/svg+xml", PNG)).status, 400);
  await expect(400, "Kim", "POST", `${at(task)}/uploads`, { type: "image/png", size: 26 * 1024 * 1024, hash });
  await expect(400, "Kim", "POST", `${at(task)}/uploads`, { type: "image/png", size: 0, hash });
  await expect(404, "Robin", "GET", `${at(task)}/files`);
  await expect(403, "Alex", "DELETE", `teams/${team}/attachments/${plan.id}`);
  await expect(404, "Robin", "DELETE", `teams/${team}/attachments/${plan.id}`);
  assert.equal((await all("Robin")).attachments.length, 0);
  // A file whose bytes never arrived, or that another person uploaded, gets no entry.
  const { body: unsent } = await call("Kim", "POST", `${at(task)}/uploads`, { type: "image/png", size: 5, hash });
  await expect(409, "Kim", "POST", `${at(task)}/attachments`, { id: (unsent as { id: string }).id, name: "never-sent.png" });
  // Sam cannot name a file that Kim has uploaded and not attached yet.
  const { body: kimsUpload } = await call("Kim", "POST", `${at(task)}/uploads`, { type: "image/png", size: 5, hash });
  await expect(404, "Sam", "POST", `${at(task)}/attachments`, { id: (kimsUpload as { id: string }).id, name: "taken.png" });
  // Kim sends the ID of a file again. Another task of the team does not get it, and another team has no such file.
  const beside = randomUUID();
  await expect(200, "Kim", "POST", `teams/${team}/tasks`, { id: beside, title: "Beside" });
  await expect(400, "Kim", "POST", `${at(beside)}/attachments`, { id: plan.id, name: "twice.md" });
  await expect(200, "Kim", "DELETE", at(beside));
  await expect(404, "Kim", "POST", `${at(elsewhere)}/attachments`, { id: plan.id, name: "twice.md" });
  await expect(200, "Kim", "POST", `${at(task)}/attachments`, { id: plan.id, name: "colors.md" });
  assert.equal((await all("Kim")).attachments.length, 2);
  // A removed file is gone, also for an open link.
  const opened = (await linksFor("Alex", task)).links[plan.id]!;
  await expect(200, "Sam", "DELETE", `teams/${team}/attachments/${plan.id}`);
  assert.equal((await fetch(opened)).status, 404);
  assert.deepEqual(Object.keys((await linksFor("Alex", task)).links), [photo.id]);
  // A deleted task takes its files along.
  const withFile = randomUUID();
  await expect(200, "Kim", "POST", `teams/${team}/tasks`, { id: withFile, title: "With a file" });
  const loose = await attach(appOf("Kim"), team, withFile, "loose.png", "image/png", PNG);
  const looseLink = (await linksFor("Kim", withFile)).links[loose.id]!;
  const photoLink = (await linksFor("Kim", task)).links[photo.id]!;
  await expect(200, "Kim", "DELETE", at(withFile));
  assert.equal((await fetch(looseLink)).status, 404);

  // Every address about a team, with the right that it needs.
  const [other, third] = [randomUUID(), randomUUID()];
  for (const id of [other, third]) await expect(200, "Sam", "POST", `teams/${team}/tasks`, { id, title: "Other" });
  await expect(200, "Sam", "PUT", relate(task, other));
  const said = randomUUID();
  await expect(200, "Sam", "POST", `${at(task)}/comments`, { id: said, text: "Said" });
  const kept = randomUUID();
  await expect(200, "Sam", "POST", `teams/${team}/projects`, { id: kept, name: "Kept" });
  type Right = "read" | "write" | "owner";
  const addressesOf = (id: string): [Right, string, string, unknown?][] => {
    const [root, one] = [`teams/${id}`, `teams/${id}/tasks/${task}`];
    return [
      ["owner", "PATCH", root, { name: "No" }],
      ["owner", "PUT", `${root}/code`, { code: "NO" }],
      ["owner", "PUT", `${root}/statuses`, statuses],
      ["owner", "PUT", `${root}/members/${idOf("Robin")}`, { canWrite: true }],
      ["owner", "DELETE", `${root}/members/${idOf("Kim")}`],
      ["owner", "DELETE", root],
      ["write", "POST", `${root}/projects`, { id: randomUUID(), name: "No" }],
      ["write", "PATCH", `${root}/projects/${kept}`, { name: "No" }],
      ["write", "DELETE", `${root}/projects/${kept}`],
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
  await expect(200, "Sam", "POST", "teams", { id: sams, name: "Garden" });
  const unchanged = await all("Sam");
  for (const [right, ...address] of addressesOf(team)) {
    await expect(404, "Robin", ...address);
    await expect(right === "read" ? 200 : 403, "Alex", ...address);
    if (right === "owner") await expect(403, "Kim", ...address);
  }
  // An ID that stands for all teams or for all users names no team, and neither does a team without the task.
  for (const id of ["groups", "set-everyone", "set-"]) {
    for (const [, ...address] of addressesOf(id)) await expect(404, "Sam", ...address);
  }
  for (const [, method, path, body] of addressesOf(sams).filter(([, method, path]) => path.includes(task) && method !== "DELETE")) {
    if (!path.endsWith("/files")) await expect(404, "Sam", method, path, body);
  }
  // A comment that is not there counts as deleted, and the one of the other team stays.
  await expect(200, "Sam", "DELETE", `teams/${sams}/comments/${said}`);
  await expect(404, "Sam", "DELETE", `teams/${sams}/attachments/${photo.id}`);
  assert.deepEqual(await all("Sam"), unchanged);
  assert.deepEqual((await textsOf("Sam", task)).notes, null);

  // A key is unique only inside its team. A task with the ID of another one takes no change
  // and no comment of it, and the page shows the task of the person's own team.
  await storeFor(callerOf("Kim")).in(kims).add("tasks", { id: task, title: "Copy", status: "todo", created_at: new Date(0).toISOString() });
  await expect(200, "Kim", "POST", `teams/${kims}/tasks/${task}/comments`, { id: randomUUID(), text: "On the copy" });
  await expect(200, "Sam", "PUT", `teams/${sams}/members/${idOf("Kim")}`, { canWrite: true });
  await expect(200, "Kim", "PUT", `teams/${kims}/members/${idOf("Sam")}`, { canWrite: false });
  const withCopy = await all("Sam");
  assert.deepEqual(withCopy.tasks.filter((t) => t.id === task).map((t) => [t.team_id, t.title]), [[team, "Paint"]]);
  assert.deepEqual(withCopy.comments, unchanged.comments);
  await expect(200, "Kim", "DELETE", `teams/${kims}/tasks/${task}`);
  assert.deepEqual((await all("Sam")).comments, unchanged.comments);

  // Who can only read the team that holds a relation cannot remove it, and learns why.
  await expect(200, "Kim", "PUT", relate(elsewhere, other));
  const keeper = (await all("Sam")).relations.find(({ a, b }) => [a, b].includes(elsewhere))?.team;
  assert.equal(keeper, kims, "the page learns which team keeps the relation");
  assert.equal((await all("Sam")).relations.length, unchanged.relations.length + 1);
  await expect(200, "Sam", "PUT", relate(other, elsewhere));
  assert.deepEqual(await call("Sam", "DELETE", relate(other, elsewhere)), {
    status: 403,
    body: { error: "You can only read the team that holds this relation" },
  });
  await expect(200, "Kim", "DELETE", relate(other, elsewhere));
  assert.equal((await all("Sam")).relations.length, unchanged.relations.length);
  await expect(200, "Kim", "DELETE", `teams/${kims}/members/${idOf("Sam")}`);

  // Who loses the access loses the team and the assignment, and can come back.
  await expect(200, "Sam", "DELETE", member("Alex"));
  assert.equal((await all("Sam")).tasks[0]?.assignee, null);
  assert.ok(!(await all("Alex")).teams.some((p) => p.id === team));
  for (const [, ...address] of addressesOf(team)) await expect(404, "Alex", ...address);
  await expect(200, "Sam", "PUT", member("Alex"), { canWrite: true });
  await expect(200, "Alex", "PATCH", at(task), { status: "todo" });

  // Nobody reaches a deleted team, and its ID does not come back.
  await expect(403, "Kim", "DELETE", `teams/${team}`);
  assert.equal((await fetch(photoLink)).status, 200, "a refused deletion takes no file");
  await expect(200, "Sam", "DELETE", `teams/${team}`);
  await expect(409, "Sam", "POST", "teams", { id: team, name: "Kitchen" });
  for (const name of ["Sam", "Kim", "Alex"] as const) {
    assert.ok(!(await all(name)).teams.some((p) => p.id === team));
    for (const [, ...address] of addressesOf(team)) await expect(404, name, ...address);
  }
  assert.equal((await fetch(photoLink)).status, 404, "a deleted team takes its files along");

  // A team whose creation stopped halfway shows under a placeholder, and its owner can name it.
  const half = newGroupId();
  await storeFor(callerOf("Robin")).createTeam(half);
  const named = async () => (await all("Robin")).teams.find((p) => p.id === half)?.name;
  assert.equal(await named(), "New team");
  assert.equal((await open("Robin")).teams.find((p) => p.id === half)?.unfinished, false);
  assert.equal(await named(), "New team");
  await expect(200, "Robin", "PATCH", `teams/${half}`, { name: "Shed" });
  assert.equal(await named(), "Shed");
  await expect(200, "Robin", "DELETE", `teams/${half}`);

  // Who deletes the first team does not get it back.
  await expect(200, "Robin", "DELETE", `teams/${starts[0].teams[0]!.id}`);
  assert.deepEqual((await open("Robin")).teams, []);
}

/**
 * Who reaches the files of a team, when Todo's server asks for them without a look at the entries. No check
 * of Todo takes part, so a failure here is one of the cloud.
 */
export async function checkFiles(appOf: (name: Name) => Server, callerOf: (name: Name) => SharedDataCaller): Promise<void> {
  const send = async (name: Name, method: string, path: string, body?: unknown) => {
    const answer = await ask(appOf(name), method, path, body);
    assert.equal(answer.status, 200, `${name}: ${method} ${path} → ${answer.status} ${JSON.stringify(answer.body)}`);
  };
  const [team, kims] = [newGroupId(), newGroupId()];
  const [task, kimsTask] = [randomUUID(), randomUUID()];
  await send("Sam", "POST", "teams", { id: team, name: "Plans" });
  await send("Kim", "POST", "teams", { id: kims, name: "Kim's" });
  await send("Sam", "POST", `teams/${team}/tasks`, { id: task, title: "Draw" });
  await send("Kim", "POST", `teams/${kims}/tasks`, { id: kimsTask, title: "Draw" });
  const person = (name: Name) => `teams/${team}/members/${idOf(name)}`;
  await send("Sam", "PUT", person("Kim"), { canWrite: true });
  await send("Sam", "PUT", person("Alex"), { canWrite: false });
  const { id, status } = await attach(appOf("Kim"), team, task, "plan.png", "image/png", PNG);
  assert.equal(status, 200);

  const filesOf = (name: Name, place = team) => storeFor(callerOf(name)).in(place);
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
  // Who loses the access loses the file, also an own one, and cannot reach it through another team.
  await send("Sam", "DELETE", person("Kim"));
  await strange("Kim");
  assert.deepEqual(await linksOf("Kim", kims), {});
  const again = await ask(appOf("Kim"), "POST", `teams/${kims}/tasks/${kimsTask}/attachments`, { id, name: "plan.png" });
  assert.equal(again.status, 404);
  await filesOf("Kim", kims).removeFile(id);
  const link = (await linksOf("Sam"))[id]!;
  assert.equal((await fetch(link)).status, 200);
  // The files go with the team, and no link opens them any more.
  await send("Sam", "DELETE", `teams/${team}`);
  for (const name of ["Sam", "Alex"] as const) await strange(name);
  assert.notEqual((await fetch(link)).status, 200);
  await send("Kim", "DELETE", `teams/${kims}`);
}
