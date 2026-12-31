/** Todo's server: the page, and the routes that check access and keep the shared entries. */
import { Hono, type Context } from "hono";
import type { SharedDataCaller } from "@starkeep/app-client";
import { createSessionRoutes, createSignInPage } from "@starkeep/app-client/auth";
import { honoOriginGate } from "@starkeep/app-client/hono";
import manifest from "../../starkeep.manifest.json" with { type: "json" };
import {
  ATTACHMENT_TYPES,
  CODE,
  codeFrom,
  DEFAULT_STATUSES,
  MAX_ATTACHMENT_MB,
  MAX_STATUSES,
  OTHER_PERSON,
  PERSON_HEADER,
  relationOf,
  type Attachment,
  type Comment,
  type Everything,
  type Found,
  type Project,
  type Relation,
  type Status,
  type Statuses,
  type Task,
  type TaskChange,
  type Texts,
} from "../shared";
import { excerptOf, wordsOf } from "../search";
import { membersOf, readableProjects, requireAccess, type MemberRow, type ProjectRow } from "./access";
import { APP_ID, Refusal, storeFor, type Store } from "./store";

export interface SignedIn {
  id: string;
  caller: SharedDataCaller;
  /** A renewed session cookie, for the answer. */
  setCookie?: string;
}

/** `notes` holds a text from before the table `texts`, until a load moves it. */
type TaskRow = Omit<Task, "parent_id" | "number"> & { created_by: string; notes: string | null };
/** A task that is a part of another one. An own table, because the test cloud adds no column to a table that exists. */
interface PartRow {
  task_id: string;
  parent_id: string;
  project_id: string;
}
interface StatusesRow {
  project_id: string;
  /** JSON of the project's statuses. A project with the default ones has no entry. */
  statuses: string;
}
interface CodeRow {
  project_id: string;
  code: string;
}
/** The project and the number are the key, so the cloud gives each number once. */
interface NumberRow {
  project_id: string;
  number: number;
  task_id: string;
}
interface CommentRow extends Comment {
  project_id: string;
  /** Empty, or a text from before the table `texts`. */
  text: string;
}
/** The notes of a task, under the task's ID, or the text of a comment, under the comment's ID. */
interface TextRow {
  id: string;
  project_id: string;
  task_id: string;
  text: string;
}
interface AttachmentRow extends Attachment {
  project_id: string;
}
interface RelationRow extends Relation {
  a_project: string;
  b_project: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function createApp(options: {
  signedIn: (req: Request) => Promise<SignedIn | null>;
  page: () => string;
}): Hono {
  const app = new Hono();
  const [handler] = manifest.infraRequirements.compute.handlers;
  app.use("*", honoOriginGate({ publicPaths: handler!.publicPaths, signInPath: "/sign-in" }));

  const signInPage = createSignInPage({ appId: APP_ID, appName: manifest.name });
  app.get("/sign-in", () => signInPage());
  const session = createSessionRoutes({ appId: APP_ID });
  app.on(["GET", "POST"], "/api/session/*", (c) => {
    const action = c.req.path.slice("/api/session/".length).split("/").filter(Boolean);
    const context = { params: Promise.resolve({ action }) };
    return c.req.method === "POST" ? session.POST(c.req.raw, context) : session.GET(c.req.raw, context);
  });

  /** Runs a route for the signed-in person. A route returns the JSON body of its answer. */
  const route =
    (run: (args: { store: Store; me: string; c: Context }) => Promise<unknown>) =>
    async (c: Context) => {
      const person = await options.signedIn(c.req.raw);
      if (!person) return Response.json({ error: "Not signed in" }, { status: 401 });
      const shown = c.req.header(PERSON_HEADER);
      if (shown && shown !== person.id) {
        return Response.json({ error: OTHER_PERSON }, { status: 409 });
      }
      const answer = await run({ store: storeFor(person.caller), me: person.id, c }).then(
        (body) => Response.json(body ?? {}),
        (err: unknown) => {
          if (!(err instanceof Refusal)) throw err;
          return Response.json({ error: err.message }, { status: err.status });
        },
      );
      answer.headers.set("Cache-Control", "no-store");
      if (person.setCookie) answer.headers.append("Set-Cookie", person.setCookie);
      return answer;
    };

  app.get("/api/all", route(({ store, me }) => everything(store, me)));
  app.get(
    "/api/find",
    route(async ({ store, me, c }): Promise<Found> => {
      const words = wordsOf(c.req.query("q") ?? "").slice(0, 10);
      if (words.length === 0) return {};
      const ids = (await readableProjects(store, me)).map(({ project }) => project.id);
      const found: Found = {};
      for (const { task_id, text } of await store.listIn<TextRow>("texts", "project_id", ids)) {
        for (const word of words) {
          const excerpt = excerptOf([text], word);
          if (excerpt !== null) (found[task_id] ??= {})[word] ??= excerpt;
        }
      }
      return found;
    }),
  );
  app.get(
    "/api/tasks/:id/texts",
    route(async ({ store, me, c }): Promise<Texts> => {
      const task = await taskOf(store, param(c, "id"));
      await requireAccess(store, me, task.project_id, "read");
      const [texts, comments] = await Promise.all([
        store.list<TextRow>("texts", { task_id: task.id }),
        store.list<CommentRow>("comments", { project_id: task.project_id, task_id: task.id }),
      ]);
      const byId = new Map(texts.map(({ id, text }) => [id, text]));
      return {
        notes: (byId.get(task.id) ?? task.notes) || null,
        comments: Object.fromEntries(comments.map(({ id, text }) => [id, byId.get(id) ?? text])),
      };
    }),
  );

  app.post(
    "/api/projects",
    route(async ({ store, c }) => {
      const body = await sent(c);
      await store.add("projects", { id: newId(body.id), name: text(body.name, "name") });
    }),
  );
  app.patch(
    "/api/projects/:id",
    route(async ({ store, me, c }) => {
      const project = await requireAccess(store, me, param(c, "id"), "owner");
      await store.change("projects", { id: project.id }, { name: text((await sent(c)).name, "name") });
    }),
  );
  app.put(
    "/api/projects/:id/code",
    route(async ({ store, me, c }) => {
      const project = await requireAccess(store, me, param(c, "id"), "owner");
      const code = text((await sent(c)).code, "code").toLocaleUpperCase("en");
      if (!CODE.test(code)) throw new Refusal(400, "A code has 1 to 6 letters and digits, and starts with a letter");
      const taken = await store.list<CodeRow>("project_codes", { created_by: me, code });
      if (taken.some((row) => row.project_id !== project.id)) {
        throw new Refusal(400, `Another project of yours has the code ${code}`);
      }
      await store.put("project_codes", { project_id: project.id, code });
    }),
  );
  app.put(
    "/api/projects/:id/statuses",
    route(async ({ store, me, c }) => {
      const project = await requireAccess(store, me, param(c, "id"), "owner");
      const next = sentStatuses(await sent(c));
      const kept = new Set(next.list.map((status) => status.id));
      const removed = (await statusesOf(store, project)).list.filter((status) => !kept.has(status.id));
      const users =
        removed.length > 0
          ? await store.list<TaskRow>("tasks", { project_id: project.id, status: { in: removed.map((s) => s.id) } })
          : [];
      const inUse = removed.find((status) => users.some((task) => task.status === status.id));
      if (inUse) throw new Refusal(400, `Tasks still have the status "${inUse.name}"`);
      await store.put("project_statuses", { project_id: project.id, statuses: JSON.stringify(next) });
    }),
  );
  app.delete(
    "/api/projects/:id",
    route(async ({ store, me, c }) => {
      const project = await requireAccess(store, me, param(c, "id"), "owner");
      // The project goes first: a run that stops halfway leaves entries that nobody can reach.
      const until = Date.now() + DELETION_MS;
      await store.remove("projects", { id: project.id });
      await store.remove("project_statuses", { project_id: project.id });
      await store.remove("project_codes", { project_id: project.id });
      for (const member of await membersOf(store, project)) {
        await store.remove("members", { project_id: project.id, person_id: member.person_id });
      }
      for (const task of await store.list<TaskRow>("tasks", { project_id: project.id })) {
        if (Date.now() > until) return;
        await removeTask(store, task);
      }
      for (const { id } of await store.list<TextRow>("texts", { project_id: project.id })) {
        await store.remove("texts", { id });
      }
      for (const { number } of await store.list<NumberRow>("numbers", { project_id: project.id })) {
        if (Date.now() > until) return;
        await store.remove("numbers", { project_id: project.id, number });
      }
      for (const part of await store.list<PartRow>("parts", { project_id: project.id })) {
        await store.remove("parts", { task_id: part.task_id });
      }
      for (const side of ["a_project", "b_project"]) {
        for (const { a, b } of await store.list<RelationRow>("relations", { [side]: project.id })) {
          await store.remove("relations", { a, b });
        }
      }
    }),
  );

  app.put(
    "/api/projects/:id/members/:person",
    route(async ({ store, me, c }) => {
      const project = await requireAccess(store, me, param(c, "id"), "owner");
      const person = param(c, "person");
      const users = await store.people();
      if (person === me || !users.some((user) => user.id === person)) {
        throw new Refusal(400, "This person cannot be added");
      }
      const canWrite = (await sent(c)).canWrite === true;
      await store.put("members", { project_id: project.id, person_id: person, can_write: canWrite });
    }),
  );
  app.delete(
    "/api/projects/:id/members/:person",
    route(async ({ store, me, c }) => {
      const project = await requireAccess(store, me, param(c, "id"), "owner");
      const person = param(c, "person");
      await store.remove("members", { project_id: project.id, person_id: person });
      const theirs = await store.list<TaskRow>("tasks", { project_id: project.id, assignee: person });
      for (const task of theirs) await store.change("tasks", { id: task.id }, { assignee: null });
    }),
  );

  app.post(
    "/api/projects/:id/tasks",
    route(async ({ store, me, c }) => {
      const project = await requireAccess(store, me, param(c, "id"), "write");
      const body = await sent(c);
      const row = {
        id: newId(body.id),
        project_id: project.id,
        title: text(body.title, "title"),
        notes: null,
        status: "",
        assignee: null,
        created_at: new Date().toISOString(),
      };
      const { fields, notes, parent } = await taskChange(store, project, row.id, body);
      const status = fields.status ?? (await statusesOf(store, project)).start;
      if (notes) await putNotes(store, row, notes);
      await store.add("tasks", { ...row, ...fields, status });
      if (parent) await store.put("parts", { task_id: row.id, parent_id: parent, project_id: project.id });
      // The task is stored. Without a number, it gets one when somebody next loads the project.
      await numberTasks(store, project.id, [row.id]).catch((err: unknown) => {
        if (!(err instanceof Refusal)) throw err;
      });
    }),
  );
  app.patch(
    "/api/tasks/:id",
    route(async ({ store, me, c }) => {
      const task = await taskOf(store, param(c, "id"));
      const project = await requireAccess(store, me, task.project_id, "write");
      const { fields, notes, parent } = await taskChange(store, project, task.id, await sent(c));
      if (notes !== undefined) await putNotes(store, task, notes);
      if (Object.keys(fields).length > 0) await store.change("tasks", { id: task.id }, fields);
      if (parent) await store.put("parts", { task_id: task.id, parent_id: parent, project_id: project.id });
      if (parent === null) await store.remove("parts", { task_id: task.id });
    }),
  );
  app.delete(
    "/api/tasks/:id",
    route(async ({ store, me, c }) => {
      const task = await taskOf(store, param(c, "id"));
      await requireAccess(store, me, task.project_id, "write");
      await removeTask(store, task);
      for (const side of ["task_id", "parent_id"]) {
        for (const part of await store.list<PartRow>("parts", { [side]: task.id })) {
          await store.remove("parts", { task_id: part.task_id });
        }
      }
      for (const side of ["a", "b"]) {
        for (const { a, b } of await store.list<RelationRow>("relations", { [side]: task.id })) {
          await store.remove("relations", { a, b });
        }
      }
    }),
  );

  // A relation belongs to both tasks. Who can write one of them and read the other changes it.
  app.put(
    "/api/tasks/:id/relations/:other",
    route(async ({ store, me, c }) => {
      const { task, other } = await relatedPair(store, me, c);
      const pair = relationOf(task.id, other.id);
      const [a, b] = pair.a === task.id ? [task, other] : [other, task];
      await store.put("relations", { ...pair, a_project: a.project_id, b_project: b.project_id });
    }),
  );
  app.delete(
    "/api/tasks/:id/relations/:other",
    route(async ({ store, me, c }) => {
      const { task, other } = await relatedPair(store, me, c);
      await store.remove("relations", { ...relationOf(task.id, other.id) });
    }),
  );

  app.post(
    "/api/tasks/:id/comments",
    route(async ({ store, me, c }) => {
      const task = await taskOf(store, param(c, "id"));
      await requireAccess(store, me, task.project_id, "write");
      const body = await sent(c);
      const place = { id: newId(body.id), project_id: task.project_id, task_id: task.id };
      // The text goes first, so nobody sees a comment without its text.
      await store.add("texts", { ...place, text: text(body.text, "text") });
      await store.add("comments", { ...place, text: "", created_at: new Date().toISOString() });
    }),
  );
  app.delete(
    "/api/comments/:id",
    route(async ({ store, me, c }) => {
      const [comment] = await store.list<CommentRow>("comments", { id: param(c, "id") });
      if (!comment) throw new Refusal(404, "Not found");
      const project = await requireAccess(store, me, comment.project_id, "write");
      if (comment.created_by !== me && project.created_by !== me) {
        throw new Refusal(403, "Only the author or the project's owner can delete this");
      }
      await store.remove("comments", { id: comment.id });
      await store.remove("texts", { id: comment.id });
    }),
  );

  // The page sends the bytes to Starkeep over a link, and never through this server.
  app.post(
    "/api/tasks/:id/uploads",
    route(async ({ store, me, c }) => {
      const task = await taskOf(store, param(c, "id"));
      await requireAccess(store, me, task.project_id, "write");
      const { type, size, hash } = await sent(c);
      if (typeof type !== "string" || !ATTACHMENT_TYPES.includes(type)) {
        throw new Refusal(400, "Only images and Markdown files");
      }
      if (typeof size !== "number" || !(size > 0 && size <= MAX_ATTACHMENT_MB * 1024 * 1024)) {
        throw new Refusal(400, `A file can have up to ${MAX_ATTACHMENT_MB} MB`);
      }
      if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) throw new Refusal(400, "The file is not valid");
      return store.startFile({ mimeType: type, sizeBytes: size, contentHash: hash });
    }),
  );
  app.post(
    "/api/tasks/:id/attachments",
    route(async ({ store, me, c }) => {
      const task = await taskOf(store, param(c, "id"));
      await requireAccess(store, me, task.project_id, "write");
      const body = await sent(c);
      const name = text(body.name, "name");
      // Starkeep confirms a file only for the person who uploaded it.
      const file = await store.keepFile(newId(body.id));
      const [place, created_at] = [{ project_id: task.project_id, task_id: task.id }, new Date().toISOString()];
      const row = { id: file.id, ...place, name, type: file.mimeType, size: file.sizeBytes, created_at };
      const added = await store.add("attachments", row).catch(async (err: unknown) => {
        // Nothing names the file now, and Starkeep never removes a confirmed file by itself.
        await store.removeFile(file.id);
        throw err;
      });
      if (!added.added && (await attachmentOf(store, file.id)).task_id !== task.id) {
        throw new Refusal(400, "The file belongs to another task");
      }
    }),
  );
  app.get(
    "/api/tasks/:id/files",
    route(async ({ store, me, c }) => {
      const task = await taskOf(store, param(c, "id"));
      await requireAccess(store, me, task.project_id, "read");
      return { links: await store.linksOf(await store.list<AttachmentRow>("attachments", { task_id: task.id })) };
    }),
  );
  app.delete(
    "/api/attachments/:id",
    route(async ({ store, me, c }) => {
      const attachment = await attachmentOf(store, param(c, "id"));
      await requireAccess(store, me, attachment.project_id, "write");
      await removeAttachment(store, attachment);
    }),
  );

  app.get("/", (c) => c.html(options.page(), 200, { "Cache-Control": "no-store" }));
  app.notFound((c) => c.json({ error: "Not found" }, 404));
  return app;
}

/** Asks two questions at a time: a cloud runs few functions at once, and other people load too. */
async function everything(store: Store, me: string): Promise<Everything> {
  let readable = await readableProjects(store, me);
  if (!readable.some(({ access }) => access === "owner")) {
    // An ID that no request can choose, so nobody else can take it first. A person who
    // deletes the project does not get it back.
    const first = await store.add("projects", { id: `first-${me}`, name: "My tasks" });
    if (first.added) readable = await readableProjects(store, me);
  }
  const byId = new Map<string, ProjectRow>(readable.map(({ project }) => [project.id, project]));

  const [members, tasks] = await Promise.all([
    store.listIn<MemberRow>("members", "project_id", byId.keys()),
    store.listIn<TaskRow>("tasks", "project_id", byId.keys()),
  ]);
  const [comments, users] = await Promise.all([
    store.listIn<CommentRow>("comments", "project_id", byId.keys()),
    store.people(),
  ]);
  await moveTexts(store, tasks, comments);
  const [codes, numbers] = await Promise.all([
    store.listIn<CodeRow>("project_codes", "project_id", byId.keys()),
    store.listIn<NumberRow>("numbers", "project_id", byId.keys()),
  ]);
  const codeById = new Map(codes.map((row) => [row.project_id, row.code]));
  for (const { project, access } of readable) {
    if (access !== "owner" || codeById.has(project.id)) continue;
    const used = new Set(readable.filter((r) => r.access === "owner").map((r) => codeById.get(r.project.id)));
    const code = freeCode(project.name, used);
    await store.add("project_codes", { project_id: project.id, code });
    codeById.set(project.id, code);
  }
  const numberById = new Map(numbers.map((row) => [row.task_id, row.number]));
  const unnumbered = tasks
    .filter((task) => !numberById.has(task.id))
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    .slice(0, NUMBERS_PER_LOAD);
  for (const projectId of new Set(unnumbered.map((task) => task.project_id))) {
    const ids = unnumbered.filter((task) => task.project_id === projectId).map((task) => task.id);
    for (const [id, number] of await numberTasks(store, projectId, ids)) numberById.set(id, number);
  }
  const [ownStatuses, parts] = await Promise.all([
    store.listIn<StatusesRow>("project_statuses", "project_id", byId.keys()),
    store.listIn<PartRow>("parts", "project_id", byId.keys()),
  ]);
  const statusesById = new Map(ownStatuses.map((row) => [row.project_id, row]));
  const parentById = new Map(parts.map((part) => [part.task_id, part.parent_id]));
  const projects: Project[] = readable.map(({ project, access }) => ({
    id: project.id,
    name: project.name,
    code: codeById.get(project.id) ?? codeFrom(project.name),
    owner: project.created_by,
    access,
    members: members
      .filter((m) => m.project_id === project.id)
      .map((m) => ({ person: m.person_id, canWrite: m.can_write })),
    statuses: parsed(statusesById.get(project.id)),
  }));

  const known = new Set(users.map((user) => user.id));
  const others = [
    ...projects.flatMap((p) => [p.owner, ...p.members.map((m) => m.person)]),
    ...comments.map((comment) => comment.created_by),
  ].filter((id) => !known.has(id));
  const [former, relations, attachments] = await Promise.all([
    others.length > 0 ? store.people([...new Set(others)]) : [],
    store.listIn<RelationRow>("relations", "a_project", byId.keys()),
    store.listIn<AttachmentRow>("attachments", "project_id", byId.keys()),
  ]);
  const taskIds = new Set(tasks.map((task) => task.id));
  return {
    me,
    people: users.map((user) => user.id),
    names: Object.fromEntries([...users, ...former].map(({ id, name }) => [id, name ?? "No name"])),
    projects: projects.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    tasks: tasks
      .map(({ id, project_id, title, status, assignee, created_at }) => ({
        id, project_id, title, status, assignee, created_at,
        number: numberById.get(id) ?? null,
        parent_id: parentById.get(id) ?? null,
      }))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
    relations: relations.filter(({ a, b }) => taskIds.has(a) && taskIds.has(b)).map(({ a, b }) => ({ a, b })),
    comments: comments
      .filter((comment) => taskIds.has(comment.task_id))
      .map(({ id, task_id, created_at, created_by }) => ({ id, task_id, created_at, created_by }))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
    attachments: attachments
      .filter((attachment) => taskIds.has(attachment.task_id))
      .map(({ id, task_id, name, type, size, created_at }) => ({ id, task_id, name, type, size, created_at }))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
  };
}

/** The cloud ends a request after 29 seconds. A large project leaves entries that nobody can reach. */
const DELETION_MS = 15_000;

/** A load moves at most this many texts from before the table `texts`, so it answers in time. */
const MOVES_PER_LOAD = 50;

async function moveTexts(store: Store, tasks: TaskRow[], comments: CommentRow[]): Promise<void> {
  const old = [
    ...tasks.filter((task) => task.notes).map((task) => ({ table: "tasks" as const, row: task, task: task.id, text: task.notes!, moved: { notes: null } })),
    ...comments.filter((comment) => comment.text).map((comment) => ({ table: "comments" as const, row: comment, task: comment.task_id, text: comment.text, moved: { text: "" } })),
  ].slice(0, MOVES_PER_LOAD);
  for (const { table, row, task, text, moved } of old) {
    // `add` leaves a newer text alone that somebody saved in the meantime.
    await store.add("texts", { id: row.id, project_id: row.project_id, task_id: task, text });
    await store.change(table, { id: row.id }, moved);
  }
}

/** Empty notes keep an entry, because a load would otherwise bring an older text back. */
async function putNotes(store: Store, task: { id: string; project_id: string; notes: string | null }, notes: string | null) {
  await store.put("texts", { id: task.id, project_id: task.project_id, task_id: task.id, text: notes ?? "" });
  if (task.notes) await store.change("tasks", { id: task.id }, { notes: null });
}

/** A load numbers at most this many tasks, so it answers in time. The next load goes on. */
const NUMBERS_PER_LOAD = 50;
const NUMBER_ATTEMPTS = 30;

/**
 * Gives each of these tasks the next number of the project. Two people can ask for
 * the same number at once, and the cloud then adds one entry and answers the
 * other person that the number is taken. The entry stays when its task goes, so
 * no number comes back.
 */
async function numberTasks(store: Store, projectId: string, taskIds: string[]): Promise<Map<string, number>> {
  const given = new Map<string, number>();
  let rows = await store.list<NumberRow>("numbers", { project_id: projectId });
  let highest = 0;
  for (const id of taskIds) {
    for (let attempt = 0; attempt < NUMBER_ATTEMPTS; attempt++) {
      const own = rows.find((row) => row.task_id === id);
      if (own) {
        given.set(id, own.number);
        break;
      }
      highest = rows.reduce((max, row) => Math.max(max, row.number), highest) + 1;
      const row = { project_id: projectId, number: highest, task_id: id };
      if ((await store.add("numbers", row)).added) rows.push(row);
      else rows = await store.list<NumberRow>("numbers", { project_id: projectId });
    }
  }
  return given;
}

function freeCode(name: string, used: ReadonlySet<string | undefined>): string {
  const code = codeFrom(name);
  for (let n = 1; ; n++) {
    const next = n === 1 ? code : `${code}${n}`;
    if (!used.has(next)) return next;
  }
}

async function taskOf(store: Store, id: string): Promise<TaskRow> {
  const [task] = await store.list<TaskRow>("tasks", { id });
  if (!task) throw new Refusal(404, "Not found");
  return task;
}

/** The two tasks of the address. The answer for a task that this person cannot read is "Not found". */
async function relatedPair(store: Store, me: string, c: Context): Promise<{ task: TaskRow; other: TaskRow }> {
  const task = await taskOf(store, param(c, "id"));
  await requireAccess(store, me, task.project_id, "write");
  const other = await taskOf(store, param(c, "other"));
  if (other.id === task.id) throw new Refusal(400, "A task cannot relate to itself");
  if (other.project_id !== task.project_id) await requireAccess(store, me, other.project_id, "read");
  return { task, other };
}

async function attachmentOf(store: Store, id: string): Promise<AttachmentRow> {
  const [attachment] = await store.list<AttachmentRow>("attachments", { id });
  if (!attachment) throw new Refusal(404, "Not found");
  return attachment;
}

/** The entry goes first, so no entry names a file that is gone. */
async function removeAttachment(store: Store, attachment: AttachmentRow): Promise<void> {
  await store.remove("attachments", { id: attachment.id });
  await store.removeFile(attachment.id);
}

async function removeTask(store: Store, task: TaskRow): Promise<void> {
  await store.remove("tasks", { id: task.id });
  for (const attachment of await store.list<AttachmentRow>("attachments", { task_id: task.id })) {
    await removeAttachment(store, attachment);
  }
  for (const comment of await store.list<CommentRow>("comments", { task_id: task.id })) {
    await store.remove("comments", { id: comment.id });
  }
  for (const { id } of await store.list<TextRow>("texts", { task_id: task.id })) await store.remove("texts", { id });
}

/**
 * The fields of a task that the body names, checked. Other fields of the body count for nothing.
 * `parent` is undefined when the body does not name it.
 */
async function taskChange(
  store: Store,
  project: ProjectRow,
  taskId: string,
  body: Record<string, unknown>,
): Promise<{ fields: Omit<TaskChange, "parent_id" | "notes">; notes?: string | null; parent?: string | null }> {
  const change: Omit<TaskChange, "parent_id" | "notes"> = {};
  const long = "notes" in body ? { notes: body.notes === null ? null : text(body.notes, "notes") } : {};
  if ("title" in body) change.title = text(body.title, "title");
  if ("status" in body) {
    const status = (await statusesOf(store, project)).list.find((s) => s.id === body.status);
    if (!status) throw new Refusal(400, "Unknown status");
    change.status = status.id;
  }
  if ("assignee" in body) {
    const { assignee } = body;
    if (assignee !== null) {
      const readers = [project.created_by, ...(await membersOf(store, project)).map((m) => m.person_id)];
      if (typeof assignee !== "string" || !readers.includes(assignee)) {
        throw new Refusal(400, "This person cannot read the project");
      }
    }
    change.assignee = assignee as string | null;
  }
  if (!("parent_id" in body)) return { fields: change, ...long };
  const parent = body.parent_id;
  if (parent === null) return { fields: change, ...long, parent };
  const [found, parts] = await Promise.all([
    typeof parent === "string" ? store.list<TaskRow>("tasks", { id: parent, project_id: project.id }) : [],
    store.list<PartRow>("parts", { project_id: project.id }),
  ]);
  if (typeof parent !== "string" || found.length === 0) throw new Refusal(400, "The parent is not in this project");
  const parentOf = new Map(parts.map((part) => [part.task_id, part.parent_id]));
  const seen = new Set<string>();
  for (let above: string | undefined = parent; above && !seen.has(above); above = parentOf.get(above)) {
    if (above === taskId) throw new Refusal(400, "A task cannot be a part of itself");
    seen.add(above);
  }
  return { fields: change, ...long, parent };
}

const parsed = (row: StatusesRow | undefined): Statuses =>
  row ? (JSON.parse(row.statuses) as Statuses) : DEFAULT_STATUSES;

const statusesOf = async (store: Store, project: ProjectRow): Promise<Statuses> =>
  parsed((await store.list<StatusesRow>("project_statuses", { project_id: project.id }))[0]);

function sentStatuses(body: Record<string, unknown>): Statuses {
  const sentList = Array.isArray(body.list) ? body.list : [];
  if (sentList.length > MAX_STATUSES) throw new Refusal(400, `A project has at most ${MAX_STATUSES} statuses`);
  const list = sentList.map((entry: unknown): Status => {
    const { id, name, done } = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
    if (typeof id !== "string" || !/^[a-z0-9-]{1,40}$/.test(id)) throw new Refusal(400, "The ID is not valid");
    return { id, name: text(name, "name").slice(0, 60), done: done === true };
  });
  if (new Set(list.map((status) => status.id)).size < list.length) throw new Refusal(400, "The ID is not valid");
  if (!list.some((status) => status.done)) throw new Refusal(400, "One status has to count as done");
  const start = list.find((status) => status.id === body.start && !status.done);
  if (!start) throw new Refusal(400, "New tasks need a status that does not count as done");
  return { list, start: start.id };
}

const param = (c: Context, name: string): string => c.req.param(name) ?? "";

async function sent(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Refusal(400, `The ${field} is empty`);
  return value.trim();
}

function newId(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new Refusal(400, "The ID is not valid");
  return value;
}
