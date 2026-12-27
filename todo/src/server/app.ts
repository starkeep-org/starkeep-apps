/** Todo's server: the page, and the routes that check access and keep the shared entries. */
import { Hono, type Context } from "hono";
import type { SharedDataCaller } from "@starkeep/app-client";
import { honoOriginGate } from "@starkeep/app-client/hono";
import {
  ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  STATUSES,
  type Attachment,
  type Comment,
  type Everything,
  type Project,
  type Task,
  type TaskChange,
} from "../shared";
import { membersOf, readableProjects, requireAccess, type MemberRow, type ProjectRow } from "./access";
import type { SharedFiles } from "./files";
import { Refusal, storeFor, type Store } from "./store";

export interface SignedIn {
  id: string;
  caller: SharedDataCaller;
}

interface TaskRow extends Task {
  created_by: string;
}
interface CommentRow extends Comment {
  project_id: string;
}
interface AttachmentRow extends Attachment {
  project_id: string;
}

const fileKey = (row: { project_id: string; task_id: string; id: string }) =>
  `${row.project_id}/${row.task_id}/${row.id}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function createApp(options: {
  signedIn: (req: Request) => Promise<SignedIn | null>;
  page: () => string;
  files: SharedFiles;
}): Hono {
  const { files } = options;
  const app = new Hono();
  app.use("*", honoOriginGate({ publicPaths: ["/_immutable/*"], signInPath: "/sign-in" }));

  /** Runs a route for the signed-in person. A route returns the answer or its JSON body. */
  const route =
    (run: (args: { store: Store; me: string; c: Context }) => Promise<unknown>) =>
    async (c: Context) => {
      const person = await options.signedIn(c.req.raw);
      if (!person) return Response.json({ error: "Not signed in" }, { status: 401 });
      try {
        const answer = await run({ store: storeFor(person.caller), me: person.id, c });
        return answer instanceof Response ? answer : Response.json(answer ?? {});
      } catch (err) {
        if (!(err instanceof Refusal)) throw err;
        return Response.json({ error: err.message }, { status: err.status });
      }
    };

  app.get("/api/all", route(({ store, me }) => everything(store, me)));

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
  app.delete(
    "/api/projects/:id",
    route(async ({ store, me, c }) => {
      const project = await requireAccess(store, me, param(c, "id"), "owner");
      // The project goes first: a run that stops halfway leaves entries that nobody can reach.
      await store.remove("projects", { id: project.id });
      for (const member of await membersOf(store, project)) {
        await store.remove("members", { project_id: project.id, person_id: member.person_id });
      }
      for (const task of await store.list<TaskRow>("tasks", { project_id: project.id })) {
        await removeTask(store, files, task);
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
        status: "todo",
        assignee: null,
        created_at: new Date().toISOString(),
      };
      await store.add("tasks", { ...row, ...(await taskChange(store, project, body)) });
    }),
  );
  app.patch(
    "/api/tasks/:id",
    route(async ({ store, me, c }) => {
      const task = await taskOf(store, param(c, "id"));
      const project = await requireAccess(store, me, task.project_id, "write");
      const patch = await taskChange(store, project, await sent(c));
      if (Object.keys(patch).length > 0) await store.change("tasks", { id: task.id }, patch);
    }),
  );
  app.delete(
    "/api/tasks/:id",
    route(async ({ store, me, c }) => {
      const task = await taskOf(store, param(c, "id"));
      await requireAccess(store, me, task.project_id, "write");
      await removeTask(store, files, task);
    }),
  );

  app.post(
    "/api/tasks/:id/comments",
    route(async ({ store, me, c }) => {
      const task = await taskOf(store, param(c, "id"));
      await requireAccess(store, me, task.project_id, "write");
      const body = await sent(c);
      await store.add("comments", {
        id: newId(body.id),
        project_id: task.project_id,
        task_id: task.id,
        text: text(body.text, "text"),
        created_at: new Date().toISOString(),
      });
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
    }),
  );

  app.post(
    "/api/tasks/:id/uploads",
    route(async ({ store, me, c }) => {
      const task = await taskOf(store, param(c, "id"));
      await requireAccess(store, me, task.project_id, "write");
      const { id, type, size } = await sent(c);
      if (typeof type !== "string" || !ATTACHMENT_TYPES.includes(type)) {
        throw new Refusal(400, "Only images and Markdown files");
      }
      if (typeof size !== "number" || !(size <= MAX_ATTACHMENT_BYTES)) {
        throw new Refusal(400, `A file can have up to ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`);
      }
      const key = fileKey({ project_id: task.project_id, task_id: task.id, id: newId(id) });
      // An upload to the ID of an attachment would replace a file that people already see.
      if (await files.stat(key)) throw new Refusal(409, "This file is already there");
      return { url: await files.uploadLink(key, type, size) };
    }),
  );
  app.post(
    "/api/tasks/:id/attachments",
    route(async ({ store, me, c }) => {
      const task = await taskOf(store, param(c, "id"));
      await requireAccess(store, me, task.project_id, "write");
      const body = await sent(c);
      const place = { id: newId(body.id), project_id: task.project_id, task_id: task.id };
      const file = await files.stat(fileKey(place));
      if (!file) throw new Refusal(400, "The file did not arrive");
      const created_at = new Date().toISOString();
      await store.add("attachments", { ...place, ...file, name: text(body.name, "name"), created_at });
    }),
  );
  app.get(
    "/api/attachments/:id/file",
    route(async ({ store, me, c }) => {
      const attachment = await attachmentOf(store, param(c, "id"));
      await requireAccess(store, me, attachment.project_id, "read");
      return c.redirect(await files.viewLink(fileKey(attachment)));
    }),
  );
  app.delete(
    "/api/attachments/:id",
    route(async ({ store, me, c }) => {
      const attachment = await attachmentOf(store, param(c, "id"));
      await requireAccess(store, me, attachment.project_id, "write");
      await removeAttachment(store, files, attachment);
    }),
  );

  app.get("/", (c) => c.html(options.page()));
  app.notFound((c) => c.json({ error: "Not found" }, 404));
  return app;
}

async function everything(store: Store, me: string): Promise<Everything> {
  let readable = await readableProjects(store, me);
  if (!readable.some(({ access }) => access === "owner")) {
    // An ID that no request can choose, so nobody else can take it first. A person who
    // deletes the project does not get it back.
    const first = await store.add("projects", { id: `first-${me}`, name: "My tasks" });
    if (first.added) readable = await readableProjects(store, me);
  }
  const byId = new Map<string, ProjectRow>(readable.map(({ project }) => [project.id, project]));

  const members = await store.listIn<MemberRow>("members", "project_id", byId.keys());
  const tasks = await store.listIn<TaskRow>("tasks", "project_id", byId.keys());
  const comments = await store.listIn<CommentRow>("comments", "project_id", byId.keys());
  const attachments = await store.listIn<AttachmentRow>("attachments", "project_id", byId.keys());
  const projects: Project[] = readable.map(({ project, access }) => ({
    id: project.id,
    name: project.name,
    owner: project.created_by,
    access,
    members: members
      .filter((m) => m.project_id === project.id)
      .map((m) => ({ person: m.person_id, canWrite: m.can_write })),
  }));

  const users = await store.people();
  const known = new Set(users.map((user) => user.id));
  const others = [
    ...projects.flatMap((p) => [p.owner, ...p.members.map((m) => m.person)]),
    ...comments.map((comment) => comment.created_by),
  ].filter((id) => !known.has(id));
  const former = others.length > 0 ? await store.people([...new Set(others)]) : [];
  const taskIds = new Set(tasks.map((task) => task.id));
  return {
    me,
    people: users.map((user) => user.id),
    names: Object.fromEntries([...users, ...former].map(({ id, name }) => [id, name ?? "No name"])),
    projects: projects.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    tasks: tasks
      .map(({ id, project_id, title, notes, status, assignee, created_at }) => ({
        id, project_id, title, notes, status, assignee, created_at,
      }))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
    comments: comments
      .filter((comment) => taskIds.has(comment.task_id))
      .map(({ id, task_id, text, created_at, created_by }) => ({ id, task_id, text, created_at, created_by }))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
    attachments: attachments
      .filter((attachment) => taskIds.has(attachment.task_id))
      .map(({ id, task_id, name, type, size, created_at }) => ({ id, task_id, name, type, size, created_at }))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
  };
}

async function taskOf(store: Store, id: string): Promise<TaskRow> {
  const [task] = await store.list<TaskRow>("tasks", { id });
  if (!task) throw new Refusal(404, "Not found");
  return task;
}

async function attachmentOf(store: Store, id: string): Promise<AttachmentRow> {
  const [attachment] = await store.list<AttachmentRow>("attachments", { id });
  if (!attachment) throw new Refusal(404, "Not found");
  return attachment;
}

async function removeAttachment(store: Store, files: SharedFiles, attachment: AttachmentRow): Promise<void> {
  await files.remove(fileKey(attachment));
  await store.remove("attachments", { id: attachment.id });
}

async function removeTask(store: Store, files: SharedFiles, task: TaskRow): Promise<void> {
  await store.remove("tasks", { id: task.id });
  for (const comment of await store.list<CommentRow>("comments", { task_id: task.id })) {
    await store.remove("comments", { id: comment.id });
  }
  for (const attachment of await store.list<AttachmentRow>("attachments", { task_id: task.id })) {
    await removeAttachment(store, files, attachment);
  }
}

/** The fields of a task that the body names, checked. Other fields of the body count for nothing. */
async function taskChange(store: Store, project: ProjectRow, body: Record<string, unknown>): Promise<TaskChange> {
  const change: TaskChange = {};
  if ("title" in body) change.title = text(body.title, "title");
  if ("notes" in body) change.notes = body.notes === null ? null : text(body.notes, "notes");
  if ("status" in body) {
    const status = STATUSES.find((s) => s === body.status);
    if (!status) throw new Refusal(400, "Unknown status");
    change.status = status;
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
  return change;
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
