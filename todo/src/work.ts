/**
 * Todo's work on tasks, with its checks. The page does this work on the browser's
 * copy, so it also works without a connection. The server does the same work for a
 * page without a copy.
 */
import { isGroupId } from "@starkeep/app-client/browser";
import { Refusal, type Entries, type InProject, type ProjectEntries } from "./entries";
import { excerptOf, wordsOf } from "./search";
import {
  CODE,
  codeFrom,
  DEFAULT_STATUSES,
  MAX_STATUSES,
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
} from "./shared";

/** What a project's owner sets. The entry has the ID {@link ABOUT} in each project. */
export interface AboutRow {
  id: string;
  name: string;
  code: string;
  /** JSON of the project's statuses, or null for the default ones. */
  statuses: string | null;
}
export type TaskRow = Omit<Task, "project_id" | "number">;
/** The number is the key, so the cloud gives each number of a project once. */
export interface NumberRow {
  number: number;
  task_id: string;
}
/** The notes of a task, under the task's ID. */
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

export const ABOUT = "about";
export const FIRST_PROJECT = "My tasks";
/** The name of a project whose creation stopped before it got one. */
export const NO_NAME = "New project";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function find(store: Entries, query: string): Promise<Found> {
  const words = wordsOf(query).slice(0, 10);
  const found: Found = {};
  if (words.length === 0) return found;
  for (const table of ["texts", "comments"] as const) {
    for (const { group_id, task_id, text } of await store.listAll<TextRow>(table)) {
      for (const word of words) {
        const excerpt = excerptOf([text], word);
        if (excerpt !== null) ((found[group_id] ??= {})[task_id] ??= {})[word] ??= excerpt;
      }
    }
  }
  return found;
}

export const renameProject = (store: Entries, project: string, name: unknown) =>
  store.in(project).change("projects", { id: ABOUT }, { name: text(name, "name") });

export async function setCode(store: Entries, project: string, me: string, sentCode: unknown): Promise<void> {
  const code = text(sentCode, "code").toLocaleUpperCase("en");
  if (!CODE.test(code)) throw new Refusal(400, "A code has 1 to 6 letters and digits, and starts with a letter");
  const taken = await store.listAll<AboutRow>("projects", { created_by: me, code });
  if (taken.some((about) => about.group_id !== project)) {
    throw new Refusal(400, `Another project of yours has the code ${code}`);
  }
  await store.in(project).change("projects", { id: ABOUT }, { code });
}

export async function setStatuses(store: Entries, projectId: string, body: Body): Promise<void> {
  const project = store.in(projectId);
  const next = sentStatuses(body);
  const kept = new Set(next.list.map((status) => status.id));
  const removed = (await statusesOf(project)).list.filter((status) => !kept.has(status.id));
  const users =
    removed.length > 0
      ? await project.list<TaskRow>("tasks", { status: { in: removed.map((status) => status.id) } })
      : [];
  const inUse = removed.find((status) => users.some((task) => task.status === status.id));
  if (inUse) throw new Refusal(400, `Tasks still have the status "${inUse.name}"`);
  await project.change("projects", { id: ABOUT }, { statuses: JSON.stringify(next) });
}

/** The task has no number yet, because the cloud alone gives it. */
export async function addTask(store: Entries, projectId: string, body: Body): Promise<void> {
  const project = store.in(projectId);
  const [id, title] = [newId(body.id), text(body.title, "title")];
  const { fields, notes } = await taskChange(store, project, projectId, id, body);
  const status = fields.status ?? (await statusesOf(project)).start;
  if (notes) await putNotes(project, id, notes);
  const created_at = new Date().toISOString();
  await project.add("tasks", { id, title, assignee: null, parent_id: null, created_at, ...fields, status });
}

export async function changeTask(store: Entries, projectId: string, id: string, body: Body): Promise<void> {
  const project = store.in(projectId);
  const { fields, notes } = await taskChange(store, project, projectId, id, body);
  if (notes !== undefined) {
    await taskIn(project, id);
    await putNotes(project, id, notes);
  }
  if (Object.keys(fields).length > 0) await project.change("tasks", { id }, fields);
}

/**
 * Deletes the task with the entries that the person may delete. A comment of another
 * person stays unless the person owns the project, and no page shows it.
 */
export async function deleteTask(store: Entries, projectId: string, me: string, id: string): Promise<void> {
  const project = store.in(projectId);
  const isOwner = (await placeIn(store, projectId)).can === "owner";
  await project.remove("tasks", { id });
  for (const table of ["attachments", "comments", "texts"] as const) {
    for (const entry of await project.list<{ id: string; created_by: string }>(table, { task_id: id })) {
      if (table !== "comments" || isOwner || entry.created_by === me) await project.remove(table, { id: entry.id });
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
}

export async function textsOf(store: Entries, projectId: string, task: string): Promise<Texts> {
  const project = store.in(projectId);
  const { id } = await taskIn(project, task);
  const [notes] = await project.list<TextRow>("texts", { id });
  const comments = await project.list<TextRow>("comments", { task_id: id });
  return { notes: notes?.text || null, comments: Object.fromEntries(comments.map((row) => [row.id, row.text])) };
}

/** The place of a task, as an address names it. */
interface At {
  project: string;
  id: string;
}

/**
 * A relation belongs to both tasks, and stands in one of their projects. Who can write
 * in the first project and read the other one adds it.
 */
export async function relate(store: Entries, one: At, other: At): Promise<void> {
  await Promise.all([taskIn(store.in(one.project), one.id), taskIn(store.in(other.project), other.id)]);
  if (one.id === other.id) throw new Refusal(400, "A task cannot relate to itself");
  const pair = relationOf(one.id, other.id);
  if ((await holdersOf(store, pair, [one.project, other.project])).length > 0) return;
  const [a_project, b_project] = pair.a === one.id ? [one.project, other.project] : [other.project, one.project];
  await store.in(one.project).put("relations", { ...pair, a_project, b_project });
}

export async function unrelate(store: Entries, one: At, other: At): Promise<void> {
  const pair = relationOf(one.id, other.id);
  for (const holder of await holdersOf(store, pair, [one.project, other.project])) {
    await store.in(holder).remove("relations", { ...pair }).catch((err: unknown) => {
      if (!(err instanceof Refusal && err.reason === "read-only") || holder === one.project) throw err;
      throw new Refusal(403, "You can only read the project that holds this relation");
    });
  }
}

/** The comment and its text are one entry, so one waiting change. */
export async function addComment(store: Entries, projectId: string, task: string, body: Body): Promise<void> {
  const project = store.in(projectId);
  const { id } = await taskIn(project, task);
  const row = { id: newId(body.id), task_id: id, text: text(body.text, "text") };
  await project.add("comments", { ...row, created_at: new Date().toISOString() });
}

/** Starkeep lets the author and the project's owner delete the comment, and nobody else. */
export const deleteComment = (store: Entries, project: string, id: string) =>
  store.in(project).remove("comments", { id });

type Body = Record<string, unknown>;

/** Everything that the page shows, without the long texts. It reads and never writes. */
export async function everything(store: Entries, me: string): Promise<Everything> {
  // Two questions at a time: a cloud runs few functions at once, and other people load too.
  const [places, users] = await Promise.all([store.projects(), store.people()]);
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
          // Two projects can hold one relation. The one that the person can only read then counts, because it stops a removal.
          .sort((one, other) => Number(canWrite.has(other.group_id)) - Number(canWrite.has(one.group_id)))
          .map(({ a, b, group_id }) => [`${a} ${b}`, { a, b, project: group_id }]),
      ).values(),
    ],
    comments: seenComments.map(({ id, task_id, created_at, created_by }) => ({ id, task_id, created_at, created_by })),
    attachments: attachments
      .filter(isShown)
      .sort(byAge)
      .map(({ id, task_id, name, type, size, created_at }) => ({ id, task_id, name, type, size, created_at })),
  };
}

export const byAge = (a: { id: string; created_at: string }, b: { id: string; created_at: string }): number =>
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
async function otherPeople(store: Entries, projects: Project[], comments: InProject<Comment>[], known: ReadonlySet<string>) {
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
export const unlessRefused = <T, O>(value: Promise<T>, other: O): Promise<T | O> =>
  value.catch((err: unknown) => {
    if (!(err instanceof Refusal)) throw err;
    return other;
  });

const putNotes = (project: ProjectEntries, task: string, notes: string | null) =>
  project.put("texts", { id: task, task_id: task, text: notes ?? "" });

/** A load numbers at most this many tasks, so it answers in time. The next load goes on. */
export const NUMBERS_PER_LOAD = 50;
const NUMBER_ATTEMPTS = 30;

/**
 * Gives each of these tasks the next number of the project. Two people can ask for
 * the same number at once, and the cloud then adds one entry and answers the
 * other person that the number is taken. The entry stays when its task goes, so
 * no number comes back.
 */
export async function numberTasks(project: ProjectEntries, taskIds: string[]): Promise<Map<string, number>> {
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

export function freeCode(name: string, used: ReadonlySet<string | undefined>): string {
  const code = codeFrom(name);
  for (let n = 1; ; n++) {
    const next = n === 1 ? code : `${code}${n}`;
    if (!used.has(next)) return next;
  }
}

export async function taskIn(project: ProjectEntries, id: string): Promise<TaskRow> {
  const [task] = await project.list<TaskRow>("tasks", { id });
  if (!task) throw new Refusal(404, "Not found");
  return task;
}

/** The project with its people and the right of the person who asks. */
async function placeIn(store: Entries, projectId: string) {
  const place = (await store.projects()).find(({ id }) => id === projectId);
  if (!place) throw new Refusal(404, "Not found");
  return place;
}

/** Which of these projects hold the relation. Both can, when two people add it at the same moment. */
async function holdersOf(store: Entries, pair: Relation, projects: string[]): Promise<string[]> {
  const holds = async (id: string) => (await store.in(id).list("relations", { ...pair })).length > 0;
  const each = await Promise.all([...new Set(projects)].map(async (id) => ((await holds(id)) ? [id] : [])));
  return each.flat();
}

/** The fields of a task that the body names, checked. Other fields of the body count for nothing. */
async function taskChange(
  store: Entries,
  project: ProjectEntries,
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

async function requireParent(project: ProjectEntries, taskId: string, parent: unknown): Promise<void> {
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

const statusesOf = async (project: ProjectEntries): Promise<Statuses> =>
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

export function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Refusal(400, `The ${field} is empty`);
  return value.trim();
}

export function newId(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new Refusal(400, "The ID is not valid");
  return value;
}

export function newProjectId(value: unknown): string {
  if (!isGroupId(value)) throw new Refusal(400, "The ID is not valid");
  return value;
}
