/** Todo's server: the page, and the routes that check values and keep the entries. Starkeep checks who may open a project. */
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
  PROJECT_ID,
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
import { APP_ID, Refusal, storeFor, type InProject, type ProjectStore, type Store } from "./store";

export interface SignedIn {
  id: string;
  caller: SharedDataCaller;
  /** A renewed session cookie, for the answer. */
  setCookie?: string;
}

/** What a project's owner sets. The entry has the ID {@link ABOUT} in each project. */
interface AboutRow {
  id: string;
  name: string;
  code: string;
  /** JSON of the project's statuses, or null for the default ones. */
  statuses: string | null;
}
type TaskRow = Omit<Task, "project_id" | "number">;
/** The number is the key, so the cloud gives each number of a project once. */
interface NumberRow {
  number: number;
  task_id: string;
}
/** The notes of a task, under the task's ID, or the text of a comment, under the comment's ID. */
interface TextRow {
  id: string;
  task_id: string;
  text: string;
}
/** Stands in the project from whose task somebody added it. */
interface RelationRow extends Relation {
  a_project: string;
  b_project: string;
}

const ABOUT = "about";
const FIRST_PROJECT = "My tasks";
/** The name of a project whose creation stopped before it got one. */
const NO_NAME = "New project";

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

  /** A route about one project. Starkeep checks the person's right in it at each call of `project`. */
  const projectRoute = (
    run: (args: { store: Store; project: ProjectStore; projectId: string; me: string; c: Context }) => Promise<unknown>,
  ) =>
    route(async ({ store, me, c }) => {
      const projectId = param(c, "project");
      return run({ store, project: store.in(projectId), projectId, me, c });
    });

  app.get("/api/all", route(({ store, me }) => everything(store, me)));
  app.get(
    "/api/find",
    route(async ({ store, c }): Promise<Found> => {
      const words = wordsOf(c.req.query("q") ?? "").slice(0, 10);
      if (words.length === 0) return {};
      const found: Found = {};
      for (const { group_id, task_id, text } of await store.listAll<TextRow>("texts")) {
        for (const word of words) {
          const excerpt = excerptOf([text], word);
          if (excerpt !== null) ((found[group_id] ??= {})[task_id] ??= {})[word] ??= excerpt;
        }
      }
      return found;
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
      // A load that saw the project without its entry may have added one with another name.
      await store.in(id).put("projects", { id: ABOUT, name, code: freeCode(name, used), statuses: null });
    }),
  );
  app.patch(
    "/api/projects/:project",
    projectRoute(async ({ project, c }) => {
      await project.change("projects", { id: ABOUT }, { name: text((await sent(c)).name, "name") });
    }),
  );
  app.put(
    "/api/projects/:project/code",
    projectRoute(async ({ store, project, projectId, me, c }) => {
      const code = text((await sent(c)).code, "code").toLocaleUpperCase("en");
      if (!CODE.test(code)) throw new Refusal(400, "A code has 1 to 6 letters and digits, and starts with a letter");
      const taken = await store.listAll<AboutRow>("projects", { created_by: me, code });
      if (taken.some((about) => about.group_id !== projectId)) {
        throw new Refusal(400, `Another project of yours has the code ${code}`);
      }
      await project.change("projects", { id: ABOUT }, { code });
    }),
  );
  app.put(
    "/api/projects/:project/statuses",
    projectRoute(async ({ project, c }) => {
      const next = sentStatuses(await sent(c));
      const kept = new Set(next.list.map((status) => status.id));
      const removed = (await statusesOf(project)).list.filter((status) => !kept.has(status.id));
      const users =
        removed.length > 0
          ? await project.list<TaskRow>("tasks", { status: { in: removed.map((status) => status.id) } })
          : [];
      const inUse = removed.find((status) => users.some((task) => task.status === status.id));
      if (inUse) throw new Refusal(400, `Tasks still have the status "${inUse.name}"`);
      await project.change("projects", { id: ABOUT }, { statuses: JSON.stringify(next) });
    }),
  );
  app.delete(
    "/api/projects/:project",
    projectRoute(async ({ store, project, projectId }) => {
      // Starkeep refuses the deletion to everybody else, but the files go before it and know no owner.
      if ((await placeIn(store, projectId)).can !== "owner") throw new Refusal(403, "Only the owner can change this");
      const until = Date.now() + DELETION_MS;
      for (const { id } of await project.list<Attachment>("attachments")) {
        if (Date.now() > until) break;
        await store.removeFile(id);
      }
      await project.deleteProject();
    }),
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
      const [id, title] = [newId(body.id), text(body.title, "title")];
      const { fields, notes } = await taskChange(store, project, projectId, id, body);
      const status = fields.status ?? (await statusesOf(project)).start;
      if (notes) await putNotes(project, id, notes);
      const created_at = new Date().toISOString();
      await project.add("tasks", { id, title, assignee: null, parent_id: null, created_at, ...fields, status });
      // The task is stored. Without a number, it gets one when a person who can write next loads the project.
      await unlessRefused(numberTasks(project, [id]), null);
    }),
  );
  app.patch(
    "/api/projects/:project/tasks/:id",
    projectRoute(async ({ store, project, projectId, c }) => {
      const id = param(c, "id");
      const { fields, notes } = await taskChange(store, project, projectId, id, await sent(c));
      if (notes !== undefined) {
        await taskIn(project, id);
        await putNotes(project, id, notes);
      }
      if (Object.keys(fields).length > 0) await project.change("tasks", { id }, fields);
    }),
  );
  app.delete(
    "/api/projects/:project/tasks/:id",
    projectRoute(async ({ store, project, c }) => {
      const id = param(c, "id");
      await project.remove("tasks", { id });
      for (const attachment of await project.list<Attachment>("attachments", { task_id: id })) {
        await removeAttachment(store, project, attachment.id);
      }
      for (const table of ["comments", "texts"] as const) {
        for (const entry of await project.list<{ id: string }>(table, { task_id: id })) {
          await project.remove(table, { id: entry.id });
        }
      }
      for (const part of await project.list<TaskRow>("tasks", { parent_id: id })) {
        await project.change("tasks", { id: part.id }, { parent_id: null });
      }
      // A relation that another project holds stays there, and no page shows it without this task.
      for (const side of ["a", "b"]) {
        for (const { a, b } of await project.list<RelationRow>("relations", { [side]: id })) {
          await project.remove("relations", { a, b });
        }
      }
    }),
  );
  app.get(
    "/api/projects/:project/tasks/:id/texts",
    projectRoute(async ({ project, c }): Promise<Texts> => {
      const { id } = await taskIn(project, param(c, "id"));
      const texts = new Map((await project.list<TextRow>("texts", { task_id: id })).map((row) => [row.id, row.text]));
      const notes = texts.get(id) || null;
      texts.delete(id);
      return { notes, comments: Object.fromEntries(texts) };
    }),
  );

  // A relation belongs to both tasks, and stands in one of their projects. Who can write
  // in the first project and read the other one adds it.
  const relationPath = "/api/projects/:project/tasks/:id/relations/:otherProject/:other";
  app.put(
    relationPath,
    projectRoute(async ({ store, project, projectId, c }) => {
      const [id, otherId, otherProject] = [param(c, "id"), param(c, "other"), param(c, "otherProject")];
      await Promise.all([taskIn(project, id), taskIn(store.in(otherProject), otherId)]);
      if (id === otherId) throw new Refusal(400, "A task cannot relate to itself");
      const pair = relationOf(id, otherId);
      if ((await holdersOf(store, pair, [projectId, otherProject])).length > 0) return;
      const [a_project, b_project] = pair.a === id ? [projectId, otherProject] : [otherProject, projectId];
      await project.put("relations", { ...pair, a_project, b_project });
    }),
  );
  app.delete(
    relationPath,
    projectRoute(async ({ store, projectId, c }) => {
      const pair = relationOf(param(c, "id"), param(c, "other"));
      for (const holder of await holdersOf(store, pair, [projectId, param(c, "otherProject")])) {
        await store.in(holder).remove("relations", { ...pair }).catch((err: unknown) => {
          if (!(err instanceof Refusal && err.reason === "read-only") || holder === projectId) throw err;
          throw new Refusal(403, "You can only read the project that holds this relation");
        });
      }
    }),
  );

  app.post(
    "/api/projects/:project/tasks/:id/comments",
    projectRoute(async ({ project, c }) => {
      const task = await taskIn(project, param(c, "id"));
      const body = await sent(c);
      const place = { id: newId(body.id), task_id: task.id };
      // The text goes first, so nobody sees a comment without its text.
      await project.add("texts", { ...place, text: text(body.text, "text") });
      await project.add("comments", { ...place, created_at: new Date().toISOString() });
    }),
  );
  app.delete(
    "/api/projects/:project/comments/:id",
    projectRoute(async ({ store, project, projectId, me, c }) => {
      const [comment] = await project.list<Comment>("comments", { id: param(c, "id") });
      if (!comment) throw new Refusal(404, "Not found");
      if (comment.created_by !== me && (await placeIn(store, projectId)).can !== "owner") {
        throw new Refusal(403, "Only the author or the project's owner can delete this");
      }
      await project.remove("comments", { id: comment.id });
      await project.remove("texts", { id: comment.id });
    }),
  );

  // The page sends the bytes to Starkeep over a link, and never through this server.
  app.post(
    "/api/projects/:project/tasks/:id/uploads",
    projectRoute(async ({ store, project, projectId, c }) => {
      await requireWrite(store, projectId);
      await taskIn(project, param(c, "id"));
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
    "/api/projects/:project/tasks/:id/attachments",
    projectRoute(async ({ store, project, projectId, c }) => {
      await requireWrite(store, projectId);
      const task = await taskIn(project, param(c, "id"));
      const body = await sent(c);
      const [name, id] = [text(body.name, "name"), newId(body.id)];
      // One file belongs to one task, because its removal takes the file from all.
      const [held] = await store.listAll<Attachment>("attachments", { id });
      if (held?.group_id === projectId && held.task_id === task.id) return;
      if (held) throw new Refusal(400, "The file belongs to another task");
      // Starkeep confirms a file only for the person who uploaded it.
      const file = await store.keepFile(id);
      const created_at = new Date().toISOString();
      const row = { id: file.id, task_id: task.id, name, type: file.mimeType, size: file.sizeBytes, created_at };
      await project.add("attachments", row).catch(async (err: unknown) => {
        // Nothing names the file now, and Starkeep never removes a confirmed file by itself.
        await store.removeFile(file.id);
        throw err;
      });
    }),
  );
  app.get(
    "/api/projects/:project/tasks/:id/files",
    projectRoute(async ({ store, project, c }) => ({
      links: await store.linksOf(await project.list<Attachment>("attachments", { task_id: param(c, "id") })),
    })),
  );
  app.delete(
    "/api/projects/:project/attachments/:id",
    projectRoute(async ({ store, project, c }) => {
      const [attachment] = await project.list<Attachment>("attachments", { id: param(c, "id") });
      if (!attachment) throw new Refusal(404, "Not found");
      await removeAttachment(store, project, attachment.id);
    }),
  );

  app.get("/", (c) => c.html(options.page(), 200, { "Cache-Control": "no-store" }));
  app.notFound((c) => c.json({ error: "Not found" }, 404));
  return app;
}

/** Asks two questions at a time: a cloud runs few functions at once, and other people load too. */
async function everything(store: Store, me: string): Promise<Everything> {
  const [places, users] = await Promise.all([store.projects(), store.people()]);
  const first = await store.firstProjectOf(me);
  if (!places.some(({ can }) => can === "owner")) {
    // Null for a person who deleted the first project. It does not come back.
    const created = await store.createProject(first);
    if (created) places.push(created);
  }
  const [abouts, allTasks] = await Promise.all([
    store.listAll<AboutRow>("projects"),
    store.listAll<TaskRow>("tasks"),
  ]);
  const [comments, numbers] = await Promise.all([
    store.listAll<Comment>("comments"),
    store.listAll<NumberRow>("numbers"),
  ]);
  const [relations, attachments] = await Promise.all([
    store.listAll<RelationRow>("relations"),
    store.listAll<Attachment>("attachments"),
  ]);

  const aboutOf = new Map<string, AboutRow>(abouts.map((about) => [about.group_id, about]));
  for (const { id, can } of places) {
    if (can !== "owner" || aboutOf.has(id)) continue;
    // The project is new, or its creation stopped halfway.
    const name = id === first ? FIRST_PROJECT : NO_NAME;
    const used = new Set(places.filter((p) => p.can === "owner").map((p) => aboutOf.get(p.id)?.code));
    const about = { id: ABOUT, name, code: freeCode(name, used), statuses: null };
    // A refusal says that somebody deleted the project since the first question.
    if (await unlessRefused(store.in(id).add("projects", about), null)) aboutOf.set(id, about);
  }
  const shown = places.filter(({ id, can }) => can !== "owner" || aboutOf.has(id));
  const projects = shown.map(({ id, can, owner, people }): Project => {
    const { name, code, statuses } = aboutOf.get(id) ?? { name: NO_NAME, code: codeFrom(NO_NAME), statuses: null };
    const members = people.map((person) => ({ person: person.id, canWrite: person.can === "write" }));
    return { id, name, code, owner, access: can, members, statuses: parsed(statuses) };
  });

  const tasks = oneForEachId(allTasks, new Map(projects.map((project) => [project.id, project])));
  const projectOf = new Map(tasks.map((task) => [task.id, task.group_id]));
  /** Whether the page shows the task that this entry of a project names. */
  const isShown = (entry: InProject<{ task_id: string }>) => projectOf.get(entry.task_id) === entry.group_id;

  const numberOf = new Map(numbers.filter(isShown).map((row) => [row.task_id, row.number]));
  const canWrite = new Set(projects.filter(({ access }) => access !== "read").map(({ id }) => id));
  const unnumbered = tasks.filter((task) => !numberOf.has(task.id) && canWrite.has(task.group_id)).slice(0, NUMBERS_PER_LOAD);
  for (const [project, theirs] of Map.groupBy(unnumbered, (task) => task.group_id)) {
    const given = await unlessRefused(numberTasks(store.in(project), theirs.map((task) => task.id)), new Map<string, number>());
    for (const [id, number] of given) numberOf.set(id, number);
  }

  const seenComments = comments.filter(isShown).sort(byAge);
  const known = new Map(users.map(({ id, name }) => [id, name]));
  for (const { id, name } of await otherPeople(store, projects, seenComments, new Set(known.keys()))) known.set(id, name);
  return {
    me,
    people: users.map((user) => user.id),
    names: Object.fromEntries([...known].map(([id, name]) => [id, name ?? "No name"])),
    projects: projects.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    tasks: tasks.map(({ id, group_id, title, status, assignee, parent_id, created_at }) => ({
      id, project_id: group_id, title, status, assignee, parent_id, created_at, number: numberOf.get(id) ?? null,
    })),
    relations: [
      ...new Map(
        relations
          .filter(({ a, b, a_project, b_project }) => projectOf.get(a) === a_project && projectOf.get(b) === b_project)
          .map(({ a, b }) => [`${a} ${b}`, { a, b }]),
      ).values(),
    ],
    comments: seenComments.map(({ id, task_id, created_at, created_by }) => ({ id, task_id, created_at, created_by })),
    attachments: attachments
      .filter(isShown)
      .sort(byAge)
      .map(({ id, task_id, name, type, size, created_at }) => ({ id, task_id, name, type, size, created_at })),
  };
}

const byAge = (a: { id: string; created_at: string }, b: { id: string; created_at: string }): number =>
  a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

/**
 * The tasks of these projects, the oldest first. The page tells tasks apart by the ID
 * alone, and a key is unique only inside its group, so a writer of one project can use
 * the ID of a task in another one. The task in the person's own project then wins, and
 * the older one otherwise.
 */
function oneForEachId(tasks: InProject<TaskRow>[], projects: ReadonlyMap<string, Project>): InProject<TaskRow>[] {
  const isOwn = (task: InProject<TaskRow>) => projects.get(task.group_id)!.access === "owner";
  const byId = new Map<string, InProject<TaskRow>>();
  for (const task of tasks.filter((t) => projects.has(t.group_id)).sort(byAge)) {
    const other = byId.get(task.id);
    if (!other || (isOwn(task) && !isOwn(other))) byId.set(task.id, task);
  }
  return [...byId.values()].sort(byAge);
}

/**
 * The people of the projects and the authors who are not among the known ones, such as
 * people without a name. Starkeep names a person who lost the app only inside a project.
 */
async function otherPeople(store: Store, projects: Project[], comments: InProject<Comment>[], known: ReadonlySet<string>) {
  const seenIn = new Map<string, string>();
  for (const { id, owner, members } of projects) for (const person of [owner, ...members.map((m) => m.person)]) seenIn.set(person, id);
  for (const { created_by, group_id } of comments) seenIn.set(created_by, group_id);
  const unknown = [...seenIn].filter(([person]) => !known.has(person));
  const found = [];
  for (const [project, people] of Map.groupBy(unknown, ([, project]) => project)) {
    found.push(...(await unlessRefused(store.in(project).names(people.map(([person]) => person)), [])));
  }
  return found;
}

/** The value, or `other` when Starkeep refuses the call. */
const unlessRefused = <T, O>(value: Promise<T>, other: O): Promise<T | O> =>
  value.catch((err: unknown) => {
    if (!(err instanceof Refusal)) throw err;
    return other;
  });

/** The cloud ends a request after 29 seconds. Files that are left then stay, and nobody can reach them. */
const DELETION_MS = 15_000;

const putNotes = (project: ProjectStore, task: string, notes: string | null) =>
  project.put("texts", { id: task, task_id: task, text: notes ?? "" });

/** A load numbers at most this many tasks, so it answers in time. The next load goes on. */
const NUMBERS_PER_LOAD = 50;
const NUMBER_ATTEMPTS = 30;

/**
 * Gives each of these tasks the next number of the project. Two people can ask for
 * the same number at once, and the cloud then adds one entry and answers the
 * other person that the number is taken. The entry stays when its task goes, so
 * no number comes back.
 */
async function numberTasks(project: ProjectStore, taskIds: string[]): Promise<Map<string, number>> {
  const given = new Map<string, number>();
  let rows = await project.list<NumberRow>("numbers");
  let highest = 0;
  for (const id of taskIds) {
    for (let attempt = 0; attempt < NUMBER_ATTEMPTS; attempt++) {
      const own = rows.find((row) => row.task_id === id);
      if (own) {
        given.set(id, own.number);
        break;
      }
      highest = rows.reduce((max, row) => Math.max(max, row.number), highest) + 1;
      const row = { number: highest, task_id: id };
      if ((await project.add("numbers", row)).added) rows.push(row);
      else rows = await project.list<NumberRow>("numbers");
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

async function taskIn(project: ProjectStore, id: string): Promise<TaskRow> {
  const [task] = await project.list<TaskRow>("tasks", { id });
  if (!task) throw new Refusal(404, "Not found");
  return task;
}

/** The project with its people and the right of the person who asks. */
async function placeIn(store: Store, projectId: string) {
  const place = (await store.projects()).find(({ id }) => id === projectId);
  if (!place) throw new Refusal(404, "Not found");
  return place;
}

/** For calls about files alone, because Starkeep checks every change of an entry itself. */
async function requireWrite(store: Store, projectId: string): Promise<void> {
  if ((await placeIn(store, projectId)).can === "read") throw new Refusal(403, "You can only read this project");
}

/** Which of these projects hold the relation. Both can, when two people add it at the same moment. */
async function holdersOf(store: Store, pair: Relation, projects: string[]): Promise<string[]> {
  const holds = async (id: string) => (await store.in(id).list("relations", { ...pair })).length > 0;
  const each = await Promise.all([...new Set(projects)].map(async (id) => ((await holds(id)) ? [id] : [])));
  return each.flat();
}

/** The entry goes first, so no entry names a file that is gone. Starkeep refuses that step to a reader. */
async function removeAttachment(store: Store, project: ProjectStore, id: string): Promise<void> {
  await project.remove("attachments", { id });
  await store.removeFile(id);
}

/** The fields of a task that the body names, checked. Other fields of the body count for nothing. */
async function taskChange(
  store: Store,
  project: ProjectStore,
  projectId: string,
  taskId: string,
  body: Record<string, unknown>,
): Promise<{ fields: Omit<TaskChange, "notes">; notes?: string | null }> {
  const fields: Omit<TaskChange, "notes"> = {};
  const long = "notes" in body ? { notes: body.notes === null ? null : text(body.notes, "notes") } : {};
  if ("title" in body) fields.title = text(body.title, "title");
  if ("status" in body) {
    const status = (await statusesOf(project)).list.find((s) => s.id === body.status);
    if (!status) throw new Refusal(400, "Unknown status");
    fields.status = status.id;
  }
  if ("assignee" in body) {
    const { assignee } = body;
    if (assignee !== null) {
      const { owner, people } = await placeIn(store, projectId);
      if (typeof assignee !== "string" || ![owner, ...people.map(({ id }) => id)].includes(assignee)) {
        throw new Refusal(400, "This person cannot read the project");
      }
    }
    fields.assignee = assignee as string | null;
  }
  if ("parent_id" in body) {
    const parent = body.parent_id;
    if (parent !== null) await requireParent(project, taskId, parent);
    fields.parent_id = parent as string | null;
  }
  return { fields, ...long };
}

async function requireParent(project: ProjectStore, taskId: string, parent: unknown): Promise<void> {
  const find = async (id: string) => (await project.list<TaskRow>("tasks", { id }))[0];
  let above = typeof parent === "string" ? await find(parent) : undefined;
  if (!above) throw new Refusal(400, "The parent is not in this project");
  const seen = new Set<string>();
  while (above && !seen.has(above.id)) {
    if (above.id === taskId) throw new Refusal(400, "A task cannot be a part of itself");
    seen.add(above.id);
    above = above.parent_id ? await find(above.parent_id) : undefined;
  }
}

const parsed = (statuses: string | null | undefined): Statuses =>
  statuses ? (JSON.parse(statuses) as Statuses) : DEFAULT_STATUSES;

const statusesOf = async (project: ProjectStore): Promise<Statuses> =>
  parsed((await project.list<AboutRow>("projects", { id: ABOUT }))[0]?.statuses);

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

function newProjectId(value: unknown): string {
  if (typeof value !== "string" || !PROJECT_ID.test(value)) throw new Refusal(400, "The ID is not valid");
  return value;
}
