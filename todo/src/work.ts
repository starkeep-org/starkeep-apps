/**
 * Todo's work on tasks, with its checks. Two kinds of checks stand here. A change answers a
 * wrong value with a {@link Refusal}. Reading also copes with entries that no check saw
 * together, such as a parent task that another person deleted at the same moment.
 */
import { Refusal, type Entries, type FirstEntry, type InTeam, type Row, type TeamEntries } from "./entries";
import { excerptOf, wordsOf } from "./search";
import {
  CODE,
  codeFrom,
  DEFAULT_STATUSES,
  MAX_STATUSES,
  relationOf,
  statusOf,
  type Attachment,
  type Comment,
  type Everything,
  type Found,
  type Project,
  type Team,
  type Relation,
  type Status,
  type Statuses,
  type Task,
  type TaskChange,
  type Texts,
} from "./shared";

/** What a team's owner sets. The entry has the ID {@link ABOUT} in each team. */
export interface AboutRow {
  id: string;
  name: string;
  code: string;
  /** The ID of the status of a new task. */
  start: string;
}
/** An entry for each status, so changes from two devices both stay. */
interface StatusRow extends Status {
  /** Counts up in the order of the statuses. A status between two others has a fraction. */
  position: number;
  /** A removed status keeps its entry, because a task can get the status at the same moment. */
  removed: boolean;
}
type Authored<T> = T & { created_by: string };
export type TaskRow = Omit<Task, "team_id">;
/** The notes of a task. */
interface NotesRow {
  task_id: string;
  text: string;
}
type CommentRow = Comment & { text: string };
/** Stands in the team from whose task somebody added it. */
interface RelationRow extends Relation {
  a_team: string;
  b_team: string;
}

export const ABOUT = "about";
/** Stands in for a name that Todo cannot read. */
const NO_NAME = "New team";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function find(store: Entries, query: string): Promise<Found> {
  const words = wordsOf(query);
  const found: Found = {};
  if (words.length === 0) return found;
  const [notes, comments] = await Promise.all([store.listAll<NotesRow>("notes"), store.listAll<CommentRow>("comments")]);
  for (const { group_id, task_id, text } of [...notes, ...comments]) {
    for (const word of words) {
      const excerpt = excerptOf([text], word);
      if (excerpt !== null) ((found[group_id] ??= {})[task_id] ??= {})[word] ??= excerpt;
    }
  }
  return found;
}

/** Needs a connection. Nobody ever sees the team without its name and its statuses. */
export async function addTeam(store: Entries, me: string, body: Body): Promise<void> {
  const name = text(body.name, "name");
  const own = await store.listAll<AboutRow>("teams", { created_by: me });
  const used = new Set(own.filter((about) => about.group_id !== body.id).map((about) => about.code));
  await store.createTeam(String(body.id), firstEntries(name, freeCode(name, used)));
}

export const firstEntries = (name: string, code: string): FirstEntry[] => [
  { table: "teams", row: { id: ABOUT, name, code, start: DEFAULT_STATUSES.start } },
  ...DEFAULT_STATUSES.list.map((status, position): FirstEntry => ({ table: "statuses", row: { ...status, position, removed: false } })),
];

export const renameTeam = (store: Entries, team: string, name: unknown) =>
  store.in(team).change("teams", { id: ABOUT }, { name: text(name, "name") });

export async function setCode(store: Entries, team: string, me: string, sentCode: unknown): Promise<void> {
  const code = text(sentCode, "code").toLocaleUpperCase("en");
  if (!CODE.test(code)) throw new Refusal(400, "A code has 1 to 6 letters and digits, and starts with a letter");
  const taken = await store.listAll<AboutRow>("teams", { created_by: me, code });
  if (taken.some((about) => about.group_id !== team)) {
    throw new Refusal(400, `Another team of yours has the code ${code}`);
  }
  await store.in(team).change("teams", { id: ABOUT }, { code });
}

/** A new status stands before the finished ones. */
export async function addStatus(store: Entries, teamId: string, body: Body): Promise<void> {
  const team = store.in(teamId);
  const [id, name] = [newId(body.id), statusName(body.name)];
  const { list, rows } = await statusesIn(team);
  const others = list.filter((status) => status.id !== id);
  if (others.length >= MAX_STATUSES) throw new Refusal(400, `A team has at most ${MAX_STATUSES} statuses`);
  const position = await placeBefore(team, others, rows, others.find((status) => status.done)?.id ?? null);
  await team.add("statuses", { id, name, done: false, position, removed: false });
}

export const renameStatus = (store: Entries, team: string, id: string, name: unknown) =>
  store.in(team).change("statuses", { id }, { name: statusName(name) });

export async function finishStatus(store: Entries, teamId: string, id: string, done: boolean): Promise<void> {
  const team = store.in(teamId);
  if (done) requireNotStart(await statusesIn(team), id);
  else requireOtherDone(await statusesIn(team), id);
  await team.change("statuses", { id }, { done });
}

/** Moves a status before another one, or behind all with null. Only the moved status changes, so moves from two devices both stay. */
export async function moveStatus(store: Entries, teamId: string, id: string, before: string | null): Promise<void> {
  const team = store.in(teamId);
  const { list, rows } = await statusesIn(team);
  const others = list.filter((status) => status.id !== id);
  await team.change("statuses", { id }, { position: await placeBefore(team, others, rows, before) });
}

/** Refuses to remove a status in use. */
export async function removeStatus(store: Entries, teamId: string, id: string): Promise<void> {
  const team = store.in(teamId);
  const statuses = await statusesIn(team);
  requireNotStart(statuses, id);
  requireOtherDone(statuses, id);
  if ((await team.list("tasks", { status: id })).length > 0) {
    throw new Refusal(400, `Tasks still have the status "${statusOf(statuses, id).name}"`);
  }
  await team.change("statuses", { id }, { removed: true });
}

/** Sets the status of new tasks. */
export async function setStart(store: Entries, teamId: string, id: string): Promise<void> {
  const team = store.in(teamId);
  if (!(await statusesIn(team)).list.some((status) => status.id === id && !status.done)) throw new Refusal(400, NEEDS_START);
  await team.change("teams", { id: ABOUT }, { start: id });
}

export async function addProject(store: Entries, team: string, body: Body): Promise<void> {
  await store.in(team).add("projects", { id: newId(body.id), name: text(body.name, "name") });
}

export const renameProject = (store: Entries, team: string, id: string, name: unknown) =>
  store.in(team).change("projects", { id }, { name: text(name, "name") });

/** The tasks stay as they are, because a task whose project is gone counts as one without a project. */
export const deleteProject = (store: Entries, team: string, id: string) => store.in(team).remove("projects", { id });

/** Starkeep numbers the task when it stores the task, so a task that waits in a browser has no number. */
export async function addTask(store: Entries, teamId: string, body: Body): Promise<void> {
  const team = store.in(teamId);
  const [id, title] = [newId(body.id), text(body.title, "title")];
  const { fields } = await taskChange(team, id, body);
  const status = fields.status ?? (await statusesIn(team)).start;
  const created_at = new Date().toISOString();
  await team.add("tasks", { id, title, assignee: null, project_id: null, parent_id: null, created_at, ...fields, status });
}

export async function changeTask(store: Entries, teamId: string, id: string, body: Body): Promise<void> {
  const team = store.in(teamId);
  const { fields, notes } = await taskChange(team, id, body);
  if (notes !== undefined) await team.put("notes", { task_id: id, text: notes ?? "" });
  if (Object.keys(fields).length > 0) await team.change("tasks", { id }, fields);
}

/** Starkeep takes along what belongs to the task. A task that was a part of it counts as a part of none. */
export const deleteTask = (store: Entries, team: string, id: string) => store.in(team).remove("tasks", { id });

export async function textsOf(store: Entries, teamId: string, task: string): Promise<Texts> {
  const team = store.in(teamId);
  const { id } = await taskIn(team, task);
  const [[notes], comments] = await Promise.all([
    team.list<NotesRow>("notes", { task_id: id }),
    team.list<CommentRow>("comments", { task_id: id }),
  ]);
  return { notes: notes?.text || null, comments: Object.fromEntries(comments.map((row) => [row.id, row.text])) };
}

/** The place of a task, as an address names it. */
interface At {
  team: string;
  id: string;
}

/**
 * A relation belongs to both tasks, and stands in one of their teams. Who can write
 * in the first team and read the other one adds it.
 */
export async function relate(store: Entries, one: At, other: At): Promise<void> {
  if (one.id === other.id) throw new Refusal(400, "A task cannot relate to itself");
  const pair = relationOf(one.id, other.id);
  if ((await holdersOf(store, pair, [one.team, other.team])).length > 0) return;
  const [a_team, b_team] = pair.a === one.id ? [one.team, other.team] : [other.team, one.team];
  await store.in(one.team).put("relations", { ...pair, a_team, b_team });
}

export async function unrelate(store: Entries, one: At, other: At): Promise<void> {
  const pair = relationOf(one.id, other.id);
  for (const holder of await holdersOf(store, pair, [one.team, other.team])) {
    await store.in(holder).remove("relations", { ...pair }).catch((err: unknown) => {
      if (!(err instanceof Refusal && err.reason === "read-only") || holder === one.team) throw err;
      throw new Refusal(403, "You can only read the team that holds this relation");
    });
  }
}

export async function addComment(store: Entries, teamId: string, task: string, body: Body): Promise<void> {
  const row = { id: newId(body.id), task_id: task, text: text(body.text, "text") };
  await store.in(teamId).add("comments", { ...row, created_at: new Date().toISOString() });
}

/** Starkeep checks the rule: the author and the team's owner delete a comment, and nobody else. */
export const deleteComment = (store: Entries, team: string, id: string) =>
  store.in(team).remove("comments", { id }).catch((err: unknown) => {
    if (!(err instanceof Refusal && err.reason === "not-author")) throw err;
    throw new Refusal(403, "Only the author or the team's owner can delete this");
  });

/** Starkeep removes the file with its entry. */
export const deleteAttachment = (store: Entries, team: string, id: string) => store.in(team).remove("attachments", { id });

type Body = Record<string, unknown>;

/** Everything that the page shows, without the long texts. It reads and never writes. */
export async function everything(store: Entries, me: string): Promise<Everything> {
  // Two questions at a time: a cloud runs few functions at once, and other people load too.
  const [places, users] = await Promise.all([store.teams(), store.people()]);
  const [abouts, statuses] = await Promise.all([
    store.listAll<Authored<AboutRow>>("teams"),
    store.listAll<Authored<StatusRow>>("statuses"),
  ]);
  const [allTasks, comments] = await Promise.all([store.listAll<TaskRow>("tasks"), store.listAll<CommentRow>("comments")]);
  const [projects, relations] = await Promise.all([
    store.listAll<Omit<Project, "team_id">>("projects"),
    store.listAll<RelationRow>("relations"),
  ]);
  const attachments = await store.listAll<Attachment>("attachments");

  // Every writer can add further entries to both tables, and only the ones of the owner count.
  const ownerOf = new Map(places.map(({ id, owner }) => [id, owner]));
  const isOwners = (entry: InTeam<Authored<object>>) => entry.created_by === ownerOf.get(entry.group_id);
  const aboutIn = new Map(abouts.filter((about) => about.id === ABOUT && isOwners(about)).map((about) => [about.group_id, about]));
  const statusesOf = Map.groupBy(statuses.filter(isOwners), (status) => status.group_id);
  const teams = places.map(({ id, can, owner, people }): Team => {
    const about = aboutIn.get(id);
    const name = about?.name.trim() || NO_NAME;
    const code = about && CODE.test(about.code) ? about.code : codeFrom(name);
    const members = people.map((person) => ({ person: person.id, canWrite: person.can === "write" }));
    return { id, name, code, owner, access: can, members, statuses: statusesFrom(statusesOf.get(id) ?? [], about?.start) };
  });

  const tasks = oneForEachId(allTasks, new Map(teams.map((team) => [team.id, team])));
  const teamOf = new Map(tasks.map((task) => [task.id, task.group_id]));
  /** Whether the page shows the task that this entry of a team names. */
  const isShown = (entry: InTeam<{ task_id: string }>) => teamOf.get(entry.task_id) === entry.group_id;

  const projectsOf = Map.groupBy(projects, (project) => project.group_id);
  const readersOf = new Map(teams.map(({ id, owner, members }) => [id, [owner, ...members.map(({ person }) => person)]]));

  const canWrite = new Set(teams.filter(({ access }) => access !== "read").map(({ id }) => id));
  const seenComments = comments.filter(isShown).sort(byAge);
  const known = new Map(users.map(({ id, name }) => [id, name]));
  for (const { id, name } of await otherPeople(store, teams, seenComments, new Set(known.keys()))) known.set(id, name);
  return {
    me,
    people: users.map((user) => user.id),
    names: Object.fromEntries([...known].map(([id, name]) => [id, name ?? "No name"])),
    teams: teams.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    projects: projects
      .map(({ id, group_id, name }) => ({ id, team_id: group_id, name }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    tasks: tasks.map(({ id, group_id, title, status, assignee, project_id, parent_id, created_at, number }) => ({
      id,
      team_id: group_id,
      title,
      status,
      // A person who left the team, and a project or a parent that somebody deleted, count as none.
      assignee: assignee !== null && readersOf.get(group_id)!.includes(assignee) ? assignee : null,
      project_id: projectsOf.get(group_id)?.some((project) => project.id === project_id) ? project_id : null,
      parent_id: parent_id !== null && teamOf.get(parent_id) === group_id ? parent_id : null,
      created_at,
      number: number ?? null,
    })),
    relations: [
      ...new Map(
        relations
          .filter(({ a, b, a_team, b_team }) => teamOf.get(a) === a_team && teamOf.get(b) === b_team)
          // Two teams can hold one relation. The one that the person can only read then counts, because it stops a removal.
          .sort((one, other) => Number(canWrite.has(other.group_id)) - Number(canWrite.has(one.group_id)))
          .map(({ a, b, group_id }) => [`${a} ${b}`, { a, b, team: group_id }]),
      ).values(),
    ],
    comments: seenComments.map(({ id, task_id, created_at, created_by }) => ({ id, task_id, created_at, created_by })),
    attachments: attachments
      .filter(isShown)
      .sort(byAge)
      .map(({ id, task_id, name, type, size, created_at }) => ({ id, task_id, name, type, size, created_at })),
    refused: await refusedIn(store, teams),
  };
}

const refusedIn = async (store: Entries, teams: Team[]) =>
  (await Promise.all(teams.map(async ({ id }) => (await store.in(id).refused()).map((change) => ({ ...change, team: id }))))).flat();

/** The person read the lines. */
export async function forget(store: Entries, team: string, changes: readonly string[]): Promise<void> {
  for (const id of changes) await store.in(team).forget(id);
}

/** Another team of the same owner with the same code. Two pages can choose one code at the same moment. */
export const withSameCode = (teams: Team[], team: Team): Team | undefined =>
  teams.find((other) => other.id !== team.id && other.owner === team.owner && other.code === team.code);

/** The task and everything below it, which cannot become its parent. It also ends in a circle of tasks. */
export function partsBelow(tasks: Task[], id: string): Set<string> {
  const found = new Set([id]);
  for (const above of found) for (const task of tasks) if (task.parent_id === above) found.add(task.id);
  return found;
}

const byAge = (a: { id: string; created_at: string }, b: { id: string; created_at: string }): number =>
  a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

/**
 * The tasks of these teams, the oldest first. The page tells tasks apart by the ID
 * alone, and a key is unique only inside its group, so a writer of one team can use
 * the ID of a task in another one. The task in the person's own team then wins, and
 * the older one otherwise.
 */
function oneForEachId(tasks: InTeam<TaskRow>[], teams: ReadonlyMap<string, Team>): InTeam<TaskRow>[] {
  const isOwn = (task: InTeam<TaskRow>) => teams.get(task.group_id)!.access === "owner";
  const byId = new Map<string, InTeam<TaskRow>>();
  for (const task of tasks.filter((t) => teams.has(t.group_id)).sort(byAge)) {
    const other = byId.get(task.id);
    if (!other || (isOwn(task) && !isOwn(other))) byId.set(task.id, task);
  }
  return [...byId.values()].sort(byAge);
}

/**
 * The people of the teams and the authors who are not among the known ones, such as
 * people without a name. Starkeep names a person who lost the app only inside a team.
 */
async function otherPeople(store: Entries, teams: Team[], comments: InTeam<Comment>[], known: ReadonlySet<string>) {
  const seenIn = new Map<string, string>();
  for (const { id, owner, members } of teams) for (const person of [owner, ...members.map((m) => m.person)]) seenIn.set(person, id);
  for (const { created_by, group_id } of comments) seenIn.set(created_by, group_id);
  const unknown = [...seenIn].filter(([person]) => !known.has(person));
  const found = [];
  for (const [team, people] of Map.groupBy(unknown, ([, team]) => team)) {
    found.push(...(await unlessRefused(store.in(team).names(people.map(([person]) => person)), [])));
  }
  return found;
}

/** The value, or `other` when Starkeep refuses the call. */
export const unlessRefused = <T, O>(value: Promise<T>, other: O): Promise<T | O> =>
  value.catch((err: unknown) => {
    if (!(err instanceof Refusal)) throw err;
    return other;
  });

export function freeCode(name: string, used: ReadonlySet<string | undefined>): string {
  const code = codeFrom(name);
  for (let n = 1; ; n++) {
    const next = n === 1 ? code : `${code}${n}`;
    if (!used.has(next)) return next;
  }
}

export async function taskIn(team: TeamEntries, id: string): Promise<TaskRow> {
  const [task] = await team.list<TaskRow>("tasks", { id });
  if (!task) throw new Refusal(404, "Not found");
  return task;
}

/** Which of these teams hold the relation. Both can, when two people add it at the same moment. */
async function holdersOf(store: Entries, pair: Relation, teams: string[]): Promise<string[]> {
  const holds = async (id: string) => (await store.in(id).list("relations", { ...pair })).length > 0;
  const each = await Promise.all([...new Set(teams)].map(async (id) => ((await holds(id)) ? [id] : [])));
  return each.flat();
}

/** The fields of a task that the body names, checked. Other fields of the body count for nothing. */
async function taskChange(
  team: TeamEntries,
  taskId: string,
  body: Record<string, unknown>,
): Promise<{ fields: Omit<TaskChange, "notes">; notes?: string | null }> {
  const fields: Omit<TaskChange, "notes"> = {};
  const long = "notes" in body ? { notes: body.notes === null ? null : text(body.notes, "notes") } : {};
  if ("title" in body) fields.title = text(body.title, "title");
  if ("status" in body) {
    const status = (await statusesIn(team)).list.find((s) => s.id === body.status);
    if (!status) throw new Refusal(400, "Unknown status");
    fields.status = status.id;
  }
  if ("assignee" in body) {
    // No check of the people: a copy learns of a new one after the next sync, and the page shows nobody outside the team.
    fields.assignee = body.assignee === null ? null : text(body.assignee, "assignee");
  }
  if ("project_id" in body) {
    const { project_id } = body;
    if (project_id !== null) {
      const [project] = typeof project_id === "string" ? await team.list("projects", { id: project_id }) : [];
      if (!project) throw new Refusal(400, "The project is not in this team");
    }
    fields.project_id = project_id as string | null;
  }
  if ("parent_id" in body) {
    const parent = body.parent_id;
    if (parent !== null) await requireParent(team, taskId, parent);
    fields.parent_id = parent as string | null;
  }
  return { fields, ...long };
}

async function requireParent(team: TeamEntries, taskId: string, parent: unknown): Promise<void> {
  const find = async (id: string) => (await team.list<TaskRow>("tasks", { id }))[0];
  let above = typeof parent === "string" ? await find(parent) : undefined;
  if (!above) throw new Refusal(400, "The parent is not in this team");
  const seen = new Set<string>();
  while (above && !seen.has(above.id)) {
    if (above.id === taskId) throw new Refusal(400, "A task cannot be a part of itself");
    seen.add(above.id);
    above = above.parent_id ? await find(above.parent_id) : undefined;
  }
}

/** The entries of the team's owner, in the order of the statuses, and what they mean. */
async function statusesIn(team: TeamEntries): Promise<Statuses & { rows: StatusRow[] }> {
  const [[about], all] = await Promise.all([
    team.list<Authored<AboutRow>>("teams", { id: ABOUT }),
    team.list<Authored<StatusRow>>("statuses"),
  ]);
  const rows = all.filter((row) => row.created_by === about?.created_by);
  return { ...statusesFrom(rows, about?.start), rows };
}

/**
 * Each change is right by itself, and two changes that meet can take the status of new
 * tasks away, or finish it. That status then stays in the list, and is not finished.
 */
function statusesFrom(rows: StatusRow[], chosen: string | undefined): Statuses {
  const start = (rows.find((row) => row.id === chosen) ?? rows.find((row) => !row.removed && !row.done))?.id;
  if (start === undefined) return DEFAULT_STATUSES;
  const sorted = rows.toSorted((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));
  const meaning = ({ id, name, done }: StatusRow): Status => ({ id, name, done: done && id !== start });
  const isGone = ({ id, removed }: StatusRow) => removed && id !== start;
  return { list: sorted.filter((row) => !isGone(row)).map(meaning), start, removed: sorted.filter(isGone).map(meaning) };
}

/** A free position among the other statuses. It numbers them again when two stand too close together. */
async function placeBefore(team: TeamEntries, others: Status[], rows: StatusRow[], before: string | null): Promise<number> {
  const index = before === null ? others.length : others.findIndex((status) => status.id === before);
  if (index < 0) throw new Refusal(400, "Unknown status");
  const positionOf = new Map(rows.map((row) => [row.id, row.position]));
  const at = (i: number) => (others[i] ? positionOf.get(others[i].id) : undefined);
  const high = at(index) ?? (at(index - 1) ?? 0) + 2;
  const low = at(index - 1) ?? high - 2;
  const middle = (low + high) / 2;
  if (low < middle && middle < high) return middle;
  for (const [i, { id }] of others.entries()) await team.change("statuses", { id }, { position: i < index ? i : i + 1 });
  return index;
}

const NEEDS_START = "New tasks need a status that does not count as done";

function requireNotStart({ start }: Statuses, id: string): void {
  if (id === start) throw new Refusal(400, NEEDS_START);
}

function requireOtherDone({ list }: Statuses, id: string): void {
  const done = list.filter((status) => status.done);
  if (done.length === 1 && done[0]!.id === id) throw new Refusal(400, "One status has to count as done");
}

const statusName = (value: unknown): string => text(value, "name").slice(0, 60);

export function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Refusal(400, `The ${field} is empty`);
  return value.trim();
}

export function newId(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new Refusal(400, "The ID is not valid");
  return value;
}
