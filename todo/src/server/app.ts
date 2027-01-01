/**
 * Todo's server: the page, and a route for each kind of work. `work.ts` holds the checks
 * of entries. This file holds what only a server does: the first project, numbers, people
 * and files. Starkeep checks who may open a project.
 */
import { Hono, type Context } from "hono";
import { isGroupId, type SharedDataCaller } from "@starkeep/app-client";
import { createSessionRoutes, createSignInPage } from "@starkeep/app-client/auth";
import { honoOriginGate } from "@starkeep/app-client/hono";
import manifest from "../../starkeep.manifest.json" with { type: "json" };
import { Refusal } from "../entries";
import { ATTACHMENT_TYPES, MAX_ATTACHMENT_MB, OTHER_PERSON, PERSON_HEADER, type Attachment, type Settled } from "../shared";
import * as work from "../work";
import { ABOUT, freeCode, MAX_NUMBERS, newId, numberTasks, taskIn, text, unlessRefused, type AboutRow, type TaskRow } from "../work";
import { APP_ID, storeFor, type ProjectStore, type Store } from "./store";

export interface SignedIn {
  id: string;
  caller: SharedDataCaller;
  /** A renewed session cookie, for the answer. */
  setCookie?: string;
}

const FIRST_PROJECT = "My tasks";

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

  /** A route about one project. Starkeep checks the person's right in it at each call of `project`. */
  const projectRoute = (
    run: (args: { store: Store; project: ProjectStore; projectId: string; me: string; c: Context }) => Promise<unknown>,
  ) =>
    route(async ({ store, me, c }) => {
      const projectId = param(c, "project");
      return run({ store, project: store.in(projectId), projectId, me, c });
    });

  app.get("/api/all", route(({ store, me }) => work.everything(store, me)));
  app.get("/api/find", route(({ store, c }) => work.find(store, c.req.query("q") ?? "")));
  // Reading writes nothing. The page asks for this when an answer of `/api/all` lacks something.
  app.post(
    "/api/settle",
    route(async ({ store, me, c }): Promise<Settled> => {
      const { first, unfinished, tasks } = await sent(c);
      const named = namedTasks(tasks);
      const changed = first === true || unfinished === true ? await settleProjects(store, me) : false;
      const numbers: Settled["numbers"] = {};
      for (const [project, ids] of named) {
        // A refusal says that the person lost the project or the right to write since the page read it.
        numbers[project] = Object.fromEntries(await unlessRefused(numberTasks(store.in(project), ids), []));
      }
      return { changed, numbers };
    }),
  );

  app.post(
    "/api/projects",
    route(async ({ store, me, c }) => {
      const body = await sent(c);
      const [id, name] = [newProjectId(body.id), text(body.name, "name")];
      const own = await store.listAll<AboutRow>("projects", { created_by: me });
      const used = new Set(own.filter((about) => about.group_id !== id).map((about) => about.code));
      if (!(await store.createProject(id))) throw new Refusal(409, "The ID is taken");
      // Another page that saw the project without its entry may have added one with another name.
      await store.in(id).put("projects", { id: ABOUT, name, code: freeCode(name, used), statuses: null });
    }),
  );
  app.patch(
    "/api/projects/:project",
    projectRoute(async ({ store, projectId, c }) => work.renameProject(store, projectId, (await sent(c)).name)),
  );
  app.put(
    "/api/projects/:project/code",
    projectRoute(async ({ store, projectId, me, c }) => work.setCode(store, projectId, me, (await sent(c)).code)),
  );
  app.put(
    "/api/projects/:project/statuses",
    projectRoute(async ({ store, projectId, c }) => work.setStatuses(store, projectId, await sent(c))),
  );
  app.delete(
    "/api/projects/:project",
    projectRoute(({ project }) => project.deleteProject()),
  );

  app.put(
    "/api/projects/:project/members/:person",
    projectRoute(async ({ project, c }) => {
      const can = (await sent(c)).canWrite === true ? "write" : "read";
      await project.setPerson(param(c, "person"), can).catch((err: unknown) => {
        if (err instanceof Refusal && err.status === 400) throw new Refusal(400, "This person cannot be added");
        throw err;
      });
    }),
  );
  app.delete(
    "/api/projects/:project/members/:person",
    projectRoute(async ({ project, c }) => {
      const person = param(c, "person");
      await project.removePerson(person);
      for (const { id } of await project.list<TaskRow>("tasks", { assignee: person })) {
        await project.change("tasks", { id }, { assignee: null });
      }
    }),
  );

  app.post(
    "/api/projects/:project/tasks",
    projectRoute(async ({ store, project, projectId, c }) => {
      const body = await sent(c);
      await work.addTask(store, projectId, body);
      // The task is stored. Without a number, it gets one when a page of a person who can write next asks.
      await unlessRefused(numberTasks(project, [newId(body.id)]), null);
    }),
  );
  app.patch(
    "/api/projects/:project/tasks/:id",
    projectRoute(async ({ store, projectId, c }) => work.changeTask(store, projectId, param(c, "id"), await sent(c))),
  );
  app.delete(
    "/api/projects/:project/tasks/:id",
    projectRoute(async ({ store, project, projectId, me, c }) => {
      const id = param(c, "id");
      const files = await project.list<Attachment>("attachments", { task_id: id });
      // The entries go first, so no entry names a file that is gone.
      await work.deleteTask(store, projectId, me, id);
      for (const file of files) await project.removeFile(file.id);
    }),
  );
  app.get(
    "/api/projects/:project/tasks/:id/texts",
    projectRoute(({ store, projectId, c }) => work.textsOf(store, projectId, param(c, "id"))),
  );

  const relationPath = "/api/projects/:project/tasks/:id/relations/:otherProject/:other";
  const both = (c: Context) =>
    [
      { project: param(c, "project"), id: param(c, "id") },
      { project: param(c, "otherProject"), id: param(c, "other") },
    ] as const;
  app.put(relationPath, projectRoute(({ store, c }) => work.relate(store, ...both(c))));
  app.delete(relationPath, projectRoute(({ store, c }) => work.unrelate(store, ...both(c))));

  app.post(
    "/api/projects/:project/tasks/:id/comments",
    projectRoute(async ({ store, projectId, c }) => work.addComment(store, projectId, param(c, "id"), await sent(c))),
  );
  app.delete(
    "/api/projects/:project/comments/:id",
    projectRoute(({ store, projectId, c }) => work.deleteComment(store, projectId, param(c, "id"))),
  );

  // The page sends the bytes to Starkeep over a link, and never through this server.
  app.post(
    "/api/projects/:project/tasks/:id/uploads",
    projectRoute(async ({ project, c }) => {
      await taskIn(project, param(c, "id"));
      const { type, size, hash } = await sent(c);
      if (typeof type !== "string" || !ATTACHMENT_TYPES.includes(type)) {
        throw new Refusal(400, "Only images and Markdown files");
      }
      if (typeof size !== "number" || !(size > 0 && size <= MAX_ATTACHMENT_MB * 1024 * 1024)) {
        throw new Refusal(400, `A file can have up to ${MAX_ATTACHMENT_MB} MB`);
      }
      if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) throw new Refusal(400, "The file is not valid");
      return project.startFile({ mimeType: type, sizeBytes: size, contentHash: hash });
    }),
  );
  app.post(
    "/api/projects/:project/tasks/:id/attachments",
    projectRoute(async ({ project, c }) => {
      const task = await taskIn(project, param(c, "id"));
      const body = await sent(c);
      const [name, id] = [text(body.name, "name"), newId(body.id)];
      // One file belongs to one task, because its removal takes the file from all.
      const [held] = await project.list<Attachment>("attachments", { id });
      if (held?.task_id === task.id) return;
      if (held) throw new Refusal(400, "The file belongs to another task");
      // Starkeep confirms a file only for the person who uploaded it, and only in this project.
      const file = await project.keepFile(id);
      const created_at = new Date().toISOString();
      const row = { id: file.id, task_id: task.id, name, type: file.mimeType, size: file.sizeBytes, created_at };
      await project.add("attachments", row).catch(async (err: unknown) => {
        // Nothing names the file now, and Starkeep never removes a confirmed file by itself.
        await unlessRefused(project.removeFile(file.id), null);
        throw err;
      });
    }),
  );
  app.get(
    "/api/projects/:project/tasks/:id/files",
    projectRoute(async ({ project, c }) => ({
      links: await project.linksOf(await project.list<Attachment>("attachments", { task_id: param(c, "id") })),
    })),
  );
  app.delete(
    "/api/projects/:project/attachments/:id",
    projectRoute(async ({ project, c }) => {
      const [attachment] = await project.list<Attachment>("attachments", { id: param(c, "id") });
      if (!attachment) throw new Refusal(404, "Not found");
      await removeAttachment(project, attachment.id);
    }),
  );

  app.get("/", (c) => c.html(options.page(), 200, { "Cache-Control": "no-store" }));
  app.notFound((c) => c.json({ error: "Not found" }, 404));
  return app;
}

/**
 * Creates the first project of a person who owns none, and gives a name to each own
 * project whose creation stopped halfway. Two pages that ask at once get one project.
 */
async function settleProjects(store: Store, me: string): Promise<boolean> {
  const [places, first] = await Promise.all([store.projects(), store.firstProjectOf(me)]);
  const own = places.filter(({ can }) => can === "owner").map(({ id }) => id);
  if (own.length === 0) {
    // Null for a person who deleted the first project. It does not come back.
    if (!(await store.createProject(first))) return false;
    own.push(first);
  }
  const codeOf = new Map((await store.listAll<AboutRow>("projects")).map((about) => [about.group_id, about.code]));
  const unnamed = own.filter((id) => !codeOf.has(id));
  for (const id of unnamed) {
    const name = id === first ? FIRST_PROJECT : work.NO_NAME;
    const code = freeCode(name, new Set(own.map((project) => codeOf.get(project))));
    // A refusal says that somebody deleted the project since the first question.
    await unlessRefused(store.in(id).add("projects", { id: ABOUT, name, code, statuses: null }), null);
    codeOf.set(id, code);
  }
  return unnamed.length > 0;
}

/** The tasks that the page wants numbers for, by project, and no more than one request numbers. */
function namedTasks(value: unknown): [string, string[]][] {
  let free = MAX_NUMBERS;
  return Object.entries(typeof value === "object" && value !== null ? value : {}).map(([project, ids]: [string, unknown]) => {
    const taken = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string").slice(0, free);
    free -= taken.length;
    return [newProjectId(project), taken];
  });
}

/** The entry goes first, so no entry names a file that is gone. */
async function removeAttachment(project: ProjectStore, id: string): Promise<void> {
  await project.remove("attachments", { id });
  await project.removeFile(id);
}

const param = (c: Context, name: string): string => c.req.param(name) ?? "";

async function sent(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
}

function newProjectId(value: unknown): string {
  if (!isGroupId(value)) throw new Refusal(400, "The ID is not valid");
  return value;
}
