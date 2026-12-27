/** Todo's server: the page, and the routes that check access and keep the shared entries. */
import { Hono, type Context } from "hono";
import type { SharedDataCaller } from "@starkeep/app-client";
import { createSessionRoutes, createSignInPage } from "@starkeep/app-client/auth";
import { honoOriginGate } from "@starkeep/app-client/hono";
import manifest from "../../starkeep.manifest.json" with { type: "json" };
import {
  STATUSES,
  type Comment,
  type Everything,
  type Project,
  type Task,
  type TaskChange,
} from "../shared";
import { membersOf, readableProjects, requireAccess, type MemberRow, type ProjectRow } from "./access";
import { APP_ID, Refusal, storeFor, type Store } from "./store";

export interface SignedIn {
  id: string;
  caller: SharedDataCaller;
  /** A renewed session cookie, for the answer. */
  setCookie?: string;
}

interface TaskRow extends Task {
  created_by: string;
}
interface CommentRow extends Comment {
  project_id: string;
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
        await removeTask(store, task);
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
      await removeTask(store, task);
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
  const projects: Project[] = readable.map(({ project, access }) => ({
    id: project.id,
    name: project.name,
    owner: project.created_by,
    access,
    members: members
      .filter((m) => m.project_id === project.id)
      .map((m) => ({ person: m.person_id, canWrite: m.can_write })),
  }));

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
  };
}

async function taskOf(store: Store, id: string): Promise<TaskRow> {
  const [task] = await store.list<TaskRow>("tasks", { id });
  if (!task) throw new Refusal(404, "Not found");
  return task;
}

async function removeTask(store: Store, task: TaskRow): Promise<void> {
  await store.remove("tasks", { id: task.id });
  for (const comment of await store.list<CommentRow>("comments", { task_id: task.id })) {
    await store.remove("comments", { id: comment.id });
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
