/**
 * Who can read and change what, through the page's own calls and Todo's server for four
 * people, on the cloud of this process. Starkeep decides, so a failure here is one of the
 * cloud, of the manifest or of a call that names the wrong team.
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { newGroupId } from "@starkeep/app-client";
import type { Api } from "../src/api";
import { Refusal } from "../src/entries";
import { filesFor, storeFor } from "../src/server/store";
import { DEFAULT_STATUSES, type Task } from "../src/shared";
import { apiOf, cloud, idOf, PNG, serverFor, type Name } from "./people";

type Call = (api: Api) => Promise<unknown>;
const all = (name: Name) => apiOf(name).all();
const does = (name: Name, call: Call) => call(apiOf(name));
async function refuses(status: number, name: Name, call: Call): Promise<void> {
  const answer = await does(name, call).then(
    () => 200,
    (err: unknown) => {
      if (!(err instanceof Refusal)) throw err;
      return err.status;
    },
  );
  assert.equal(answer, status, `${name}: ${String(call)} → ${answer}`);
}
/** One request to a person's server past the page's calls. */
async function post(name: Name, path: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await serverFor(name)(
    new Request(`http://localhost/apps/todo/api/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, body: await res.json() };
}
/** What `listAll` of the cloud holds, for a look past the page's own rules. */
const stored = (name: Name) => storeFor(cloud.caller(idOf(name)));
const newTask = (team: string) => ({ id: randomUUID(), team_id: team });
const isOpen = async (link: string) => (await fetch(link)).ok;

export async function checkAccess(): Promise<void> {
  // Everybody gets one first team, also when two windows ask at once. Reading alone creates nothing.
  assert.deepEqual((await all("Robin")).teams, []);
  const answers = await Promise.all([1, 2, 3].map(() => does("Robin", (api) => api.addFirstTeam())));
  assert.deepEqual(answers, [{ created: true }, { created: true }, { created: true }]);
  const [first] = (await all("Robin")).teams;
  assert.deepEqual([(await all("Robin")).teams.length, first!.name, first!.code], [1, "My tasks", "MT"]);
  await does("Robin", (api) => api.renameTeam(first!.id, "Shed"));
  await does("Robin", (api) => api.addFirstTeam());
  assert.equal((await all("Robin")).teams[0]!.name, "Shed");
  await does("Robin", (api) => api.deleteTeam(first!.id));
  assert.deepEqual(await does("Robin", (api) => api.addFirstTeam()), { created: false });
  assert.deepEqual((await all("Robin")).teams, [], "a deleted first team does not come back");

  // Sam owns the team, Kim writes, Alex reads, and Robin is outside.
  const team = newGroupId();
  const kims = newGroupId();
  await does("Sam", (api) => api.addTeam({ id: team, name: "Kitchen" }));
  await does("Sam", (api) => api.setMember(team, idOf("Kim"), true));
  await does("Sam", (api) => api.setMember(team, idOf("Alex"), false));
  await does("Kim", (api) => api.addTeam({ id: kims, name: "Kim's" }));
  const paint = newTask(team);
  await does("Sam", (api) => api.addTask(team, { id: paint.id, title: "Paint", assignee: idOf("Kim") }));
  await does("Kim", (api) => api.changeTask(paint, { notes: "Two coats", status: "doing" }));
  const [bySam, byKim] = [randomUUID(), randomUUID()];
  await does("Sam", (api) => api.addComment(paint, { id: bySam, text: "Green?" }));
  await does("Kim", (api) => api.addComment(paint, { id: byKim, text: "Blue" }));
  for (const name of ["Sam", "Kim", "Alex"] as const) {
    const seen = await all(name);
    assert.deepEqual(seen.tasks.map((t) => [t.id, t.number, t.status, t.assignee]), [[paint.id, 1, "doing", idOf("Kim")]]);
    assert.deepEqual(seen.comments.map((c) => c.created_by), [idOf("Sam"), idOf("Kim")]);
    assert.ok(!JSON.stringify(seen).includes("coats"), "the notes stay out of the load of all tasks");
    assert.deepEqual(await does(name, (api) => api.textsOf(paint)), { notes: "Two coats", comments: { [bySam]: "Green?", [byKim]: "Blue" } });
    assert.deepEqual(await does(name, (api) => api.find("COATS blue zebra")), { [team]: { [paint.id]: { coats: "Two coats", blue: "Blue" } } });
  }
  assert.deepEqual(await does("Robin", (api) => api.find("coats")), {});
  assert.ok(!JSON.stringify(await all("Robin")).includes(team));

  // Starkeep numbers the tasks from 1. Two people who add at once never get one number twice, and no page picks a number.
  const together = Array.from({ length: 8 }, () => newTask(team));
  await Promise.all(together.map(({ id }, i) => does(i % 2 ? "Sam" : "Kim", (api) => api.addTask(team, { id, title: `At once ${i}` }))));
  const numbers = (await all("Alex")).tasks.map((t) => t.number!);
  assert.deepEqual(numbers.toSorted((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  await stored("Kim").in(team).change("tasks", { id: paint.id }, { number: 99, title: "Paint" });
  for (const task of together) await does("Kim", (api) => api.deleteTask(task));
  const next = newTask(team);
  await does("Kim", (api) => api.addTask(team, { id: next.id, title: "Next" }));
  assert.deepEqual((await all("Kim")).tasks.map((t) => t.number), [1, 10], "a number does not come back");

  // Everybody in the team opens its files. Nobody else gets a link.
  const other = newTask(team);
  await does("Kim", (api) => api.addTask(team, { id: other.id, title: "Other" }));
  const file = (name: string, type = "image/png") => new File([PNG], name, { type });
  await does("Kim", (api) => api.addAttachment(paint, file("wall.png")));
  const [photo] = (await all("Sam")).attachments;
  const photoLink = (await apiOf("Alex").filesOf(paint)).links[photo!.id]!;
  assert.ok(await isOpen(photoLink));
  // A file belongs to one task, and only the person who uploaded it can name it.
  const upload = { type: "image/png", size: PNG.length, hash: createHash("sha256").update(PNG).digest("hex") };
  const path = ({ team_id, id }: Pick<Task, "team_id" | "id">) => `teams/${team_id}/tasks/${id}`;
  assert.equal((await post("Kim", `${path(other)}/attachments`, { id: photo!.id, name: "twice.png" })).status, 400);
  const started = await post("Kim", `${path(paint)}/uploads`, upload);
  assert.equal((await post("Kim", `${path(paint)}/attachments`, { id: started.body.id, name: "never-sent.png" })).status, 409);
  assert.equal((await post("Kim", `${path(newTask(team))}/attachments`, { id: started.body.id, name: "no-task.png" })).status, 404);
  assert.equal((await post("Sam", `${path(paint)}/attachments`, { id: started.body.id, name: "taken.png" })).status, 404);
  for (const wrong of [{ type: "image/svg+xml" }, { size: 0 }, { size: 26 * 1024 * 1024 }, { hash: "x" }]) {
    assert.equal((await post("Kim", `${path(paint)}/uploads`, { ...upload, ...wrong })).status, 400);
  }

  // Each call about a team, with the right that it needs.
  const project = randomUUID();
  await does("Kim", (api) => api.addProject({ id: project, team_id: team, name: "Hall" }));
  await does("Kim", (api) => api.relate(paint, other));
  const callsAbout = (id: string): ["read" | "write" | "owner", Call][] => {
    const [one, two] = [{ id: paint.id, team_id: id }, { id: other.id, team_id: id }];
    return [
      ["owner", (api) => api.renameTeam(id, "No")],
      ["owner", (api) => api.setCode(id, "NO")],
      ["owner", (api) => api.renameStatus(id, "blocked", "No")],
      ["owner", (api) => api.finishStatus(id, "blocked", true)],
      ["owner", (api) => api.moveStatus(id, "blocked", "backlog")],
      ["owner", (api) => api.removeStatus(id, "blocked")],
      ["owner", (api) => api.setStart(id, "blocked")],
      ["owner", (api) => api.setMember(id, idOf("Robin"), true)],
      ["owner", (api) => api.removeMember(id, idOf("Kim"))],
      ["owner", (api) => api.deleteTeam(id)],
      // Starkeep stores the entry of a writer. It counts for nothing, as the check of further entries below shows.
      ["write", (api) => api.addStatus(id, { id: randomUUID(), name: "No" })],
      ["write", (api) => api.addProject({ id: randomUUID(), team_id: id, name: "No" })],
      ["write", (api) => api.renameProject({ id: project, team_id: id, name: "" }, "No")],
      ["write", (api) => api.deleteProject({ id: project, team_id: id, name: "" })],
      ["write", (api) => api.addTask(id, { id: randomUUID(), title: "No" })],
      ["write", (api) => api.changeTask(one, { title: "No", assignee: null, parent_id: null })],
      ["write", (api) => api.changeTask(one, { notes: "No" })],
      ["write", (api) => api.deleteTask(one)],
      ["write", (api) => api.relate(one, { id: next.id, team_id: id })],
      ["write", (api) => api.unrelate(one, two)],
      ["write", (api) => api.addComment(one, { id: randomUUID(), text: "No" })],
      ["write", (api) => api.deleteComment(id, bySam)],
      ["write", (api) => api.addAttachment(one, file("no.png"))],
      ["write", (api) => api.deleteAttachment(id, photo!.id)],
      ["read", (api) => api.textsOf(one)],
      ["read", (api) => api.filesOf(one)],
    ];
  };
  const unchanged = await all("Sam");
  for (const [right, call] of callsAbout(team)) {
    await refuses(404, "Robin", call);
    await refuses(right === "read" ? 200 : 403, "Alex", call);
    if (right === "owner") await refuses(403, "Kim", call);
  }
  // A name that stands for all teams or for all users of the app names no team.
  for (const id of ["groups", "set-everyone", "set-"]) for (const [, call] of callsAbout(id)) await refuses(404, "Sam", call);
  assert.deepEqual(await all("Sam"), unchanged);

  // Everybody who writes can add an entry to each table. The team takes its name, its code and its statuses from its owner.
  for (const id of ["0", "about-2", "zzz"]) {
    await stored("Kim").in(team).add("teams", { id, name: "Kim's now", code: "KIM", start: id });
    await stored("Kim").in(team).add("statuses", { id, name: "Kim's now", done: false, position: -1, removed: false });
  }
  for (const name of ["Sam", "Alex"] as const) {
    const { name: shown, code, statuses } = (await all(name)).teams.find((t) => t.id === team)!;
    assert.deepEqual([shown, code, statuses], ["Kitchen", "KIT", DEFAULT_STATUSES]);
  }

  // A page that shows Sam's tasks saves nothing once Kim signed in.
  await refuses(409, "Kim", () => apiOf("Kim", "Sam").changeTask(paint, { title: "No" }));
  await refuses(409, "Kim", () => apiOf("Kim", "Sam").addAttachment(paint, file("no.png")));

  // Starkeep refuses an entry without a field that Todo always fills.
  const incomplete = { id: randomUUID(), task_id: paint.id, created_at: new Date().toISOString() };
  await assert.rejects(stored("Kim").in(team).add("comments", incomplete), Refusal);
  await assert.rejects(stored("Kim").in(team).add("notes", { task_id: other.id }), Refusal);
  await assert.rejects(stored("Kim").in(team).add("teams", { id: "no-start", name: "Kim's now", code: "KIM" }), Refusal);

  // The author and the owner delete a comment. Nobody rewrites the one of another person.
  await refuses(403, "Kim", (api) => api.deleteComment(team, bySam));
  for (const name of ["Kim", "Alex"] as const) {
    await assert.rejects(stored(name).in(team).change("comments", { id: bySam }, { text: "Changed" }), Refusal);
  }

  // A relation of two teams shows to people who read both, and its keeper's writers remove it.
  const elsewhere = newTask(kims);
  await does("Kim", (api) => api.addTask(kims, { id: elsewhere.id, title: "Kim's own" }));
  await does("Kim", (api) => api.relate(elsewhere, paint));
  assert.equal((await all("Kim")).relations.length, 2);
  assert.equal((await all("Sam")).relations.length, 1);
  await does("Kim", (api) => api.setMember(kims, idOf("Sam"), false));
  await assert.rejects(does("Sam", (api) => api.unrelate(paint, elsewhere)), /You can only read the team that holds this relation/);
  await does("Kim", (api) => api.removeMember(kims, idOf("Sam")));

  // A deleted task takes its comments, notes, relations and files along, whoever added them.
  await does("Sam", (api) => api.addAttachment(paint, file("plan.png")));
  const links = Object.values((await apiOf("Sam").filesOf(paint)).links);
  const part = newTask(team);
  await does("Kim", (api) => api.addTask(team, { id: part.id, title: "Part", parent_id: paint.id, project_id: project }));
  await does("Sam", (api) => api.addComment(other, { id: randomUUID(), text: "Stays" }));
  await does("Kim", (api) => api.deleteTask(paint));
  const left = async (table: "comments" | "notes" | "relations" | "attachments") => (await stored("Sam").in(team).list<any>(table)).length;
  assert.deepEqual([await left("comments"), await left("notes"), await left("relations"), await left("attachments")], [1, 0, 0, 0]);
  assert.deepEqual([links.length, ...(await Promise.all(links.map(isOpen)))], [2, false, false]);
  assert.equal((await all("Kim")).tasks.find((t) => t.id === part.id)?.parent_id, null);
  await refuses(409, "Sam", (api) => api.addComment(paint, { id: randomUUID(), text: "Too late" }));
  await refuses(409, "Sam", (api) => api.changeTask(paint, { notes: "Too late" }));
  // A deleted project leaves its tasks.
  await does("Kim", (api) => api.deleteProject({ id: project, team_id: team, name: "" }));
  assert.equal((await all("Kim")).tasks.find((t) => t.id === part.id)?.project_id, null);

  // A removed file is gone, and the person who uploaded it need not be the one who removes it.
  await does("Kim", (api) => api.addAttachment(part, file("loose.png")));
  const [[loose, looseLink] = []] = Object.entries((await apiOf("Kim").filesOf(part)).links);
  await does("Sam", (api) => api.deleteAttachment(team, loose!));
  assert.ok(!(await isOpen(looseLink!)));

  // Who loses the access loses the team, its files and the assignments.
  await does("Sam", (api) => api.changeTask(part, { assignee: idOf("Alex") }));
  await does("Kim", (api) => api.addAttachment(part, file("last.png")));
  const [[last, lastLink] = []] = Object.entries((await apiOf("Sam").filesOf(part)).links);
  for (const name of ["Alex", "Kim"] as const) {
    await does("Sam", (api) => api.removeMember(team, idOf(name)));
    for (const [, call] of callsAbout(team)) await refuses(404, name, call);
    const files = filesFor(cloud.caller(idOf(name)), team);
    for (const ask of [files.linksOf([{ id: last!, name: "last.png" }]), files.keep(last!), files.remove(last!)]) {
      await assert.rejects(ask, (err: unknown) => err instanceof Refusal && err.status === 404);
    }
  }
  assert.equal((await all("Sam")).tasks.find((t) => t.id === part.id)?.assignee, null);
  // Another team does not lead to the file either.
  assert.deepEqual(await filesFor(cloud.caller(idOf("Kim")), kims).linksOf([{ id: last!, name: "last.png" }]), {});
  await stored("Kim").in(kims).put("attachments", { id: last!, task_id: elsewhere.id, name: "x", type: "image/png", size: 1, created_at: new Date().toISOString() });
  await does("Kim", (api) => api.deleteAttachment(kims, last!));
  assert.ok(await isOpen(lastLink!), "an entry of another team removes no file");

  // A deleted team is gone for its owner too, and its ID does not come back.
  await does("Sam", (api) => api.deleteTeam(team));
  for (const [, call] of callsAbout(team)) await refuses(404, "Sam", call);
  await refuses(409, "Sam", (api) => api.addTeam({ id: team, name: "Kitchen" }));
  assert.ok(!(await isOpen(lastLink!)));
}
