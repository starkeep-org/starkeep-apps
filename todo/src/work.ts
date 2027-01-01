/**
 * Todo's work on tasks, with its checks. Two kinds of checks stand here. A change answers a
 * wrong value with a {@link Refusal}. Reading also copes with entries that no check saw
 * together, such as a parent task that another person deleted at the same moment.
 */
import { Refusal, type Entries, type InTeam, type TeamEntries } from "./entries";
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
  type Team,
  type Relation,
  type Settle,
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
  /** JSON of the team's statuses, or null for the default ones. */
  statuses: string | null;
}
export type TaskRow = Omit<Task, "team_id" | "number">;
/** The number is the key, so the cloud gives each number of a team once. */
interface NumberRow {
  number: number;
  task_id: string;
}
/** The notes of a task, under the task's ID. */
interface TextRow {
  id: string;
  task_id: string;
  text: string;
}
/** The text is null in a comment from before the text had its place here. No page shows such a comment. */
type CommentRow = Comment & { text: string | null };
/** Stands in the team from whose task somebody added it. */
interface RelationRow extends Relation {
  a_team: string;
  b_team: string;
}

export const ABOUT = "about";
/** The name of a team whose creation stopped before it got one. */
export const NO_NAME = "New team";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function find(store: Entries, query: string): Promise<Found> {
  const words = wordsOf(query).slice(0, 10);
  const found: Found = {};
  if (words.length === 0) return found;
  const [texts, comments] = await Promise.all([store.listAll<TextRow>("texts"), store.listAll<CommentRow>("comments")]);
  for (const { group_id, task_id, text } of [...texts.filter((row) => row.id === row.task_id), ...comments]) {
    for (const word of words) {
      const excerpt = excerptOf([text ?? ""], word);
      if (excerpt !== null) ((found[group_id] ??= {})[task_id] ??= {})[word] ??= excerpt;
    }
  }
  return found;
}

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

/** Refuses to remove a status in use. A removed one stays known, because a task can get it at the same moment. */
export async function setStatuses(store: Entries, teamId: string, body: Body): Promise<void> {
  const team = store.in(teamId);
  const next = sentStatuses(body);
  const before = await statusesOf(team);
  const isGone = ({ id }: Status) => !next.list.some((status) => status.id === id);
  const gone = before.list.filter(isGone);
  const users =
    gone.length > 0 ? await team.list<TaskRow>("tasks", { status: { in: gone.map((status) => status.id) } }) : [];
  const inUse = gone.find((status) => users.some((task) => task.status === status.id));
  if (inUse) throw new Refusal(400, `Tasks still have the status "${inUse.name}"`);
  // An entry holds at most 16 KiB, so the team forgets the oldest ones.
  const removed = [...before.removed.filter(isGone), ...gone].slice(-MAX_STATUSES);
  await team.change("teams", { id: ABOUT }, { statuses: JSON.stringify({ ...next, removed }) });
}

export async function addProject(store: Entries, team: string, body: Body): Promise<void> {
  await store.in(team).add("projects", { id: newId(body.id), name: text(body.name, "name") });
}

export const renameProject = (store: Entries, team: string, id: string, name: unknown) =>
  store.in(team).change("projects", { id }, { name: text(name, "name") });

/** The tasks stay as they are, because a task whose project is gone counts as one without a project. */
export const deleteProject = (store: Entries, team: string, id: string) => store.in(team).remove("projects", { id });

/** The task has no number yet. {@link numberTasks} gives it. */
export async function addTask(store: Entries, teamId: string, body: Body): Promise<void> {
  const team = store.in(teamId);
  const [id, title] = [newId(body.id), text(body.title, "title")];
  const { fields, notes } = await taskChange(store, team, teamId, id, body);
  const status = fields.status ?? (await statusesOf(team)).start;
  if (notes) await putNotes(team, id, notes);
  const created_at = new Date().toISOString();
  await team.add("tasks", { id, title, assignee: null, project_id: null, parent_id: null, created_at, ...fields, status });
}

export async function changeTask(store: Entries, teamId: string, id: string, body: Body): Promise<void> {
  const team = store.in(teamId);
  const { fields, notes } = await taskChange(store, team, teamId, id, body);
  if (notes !== undefined) {
    await taskIn(team, id);
    await putNotes(team, id, notes);
  }
  if (Object.keys(fields).length > 0) await team.change("tasks", { id }, fields);
}

/**
 * Deletes the task with the entries that the person may delete. Another person's comment
 * stays stored unless the person owns the team, and no page shows it without its task.
 */
export async function deleteTask(store: Entries, teamId: string, me: string, id: string): Promise<void> {
  const team = store.in(teamId);
  await team.remove("tasks", { id });
  for (const table of ["attachments", "texts"] as const) {
    for (const entry of await team.list<{ id: string }>(table, { task_id: id })) await team.remove(table, { id: entry.id });
  }
  const comments = await team.list<CommentRow>("comments", { task_id: id });
  const isOwn = (comment: CommentRow) => comment.created_by === me;
  const all = comments.every(isOwn) || (await placeIn(store, teamId)).can === "owner";
  for (const comment of all ? comments : comments.filter(isOwn)) await team.remove("comments", { id: comment.id });
  for (const part of await team.list<TaskRow>("tasks", { parent_id: id })) {
    await team.change("tasks", { id: part.id }, { parent_id: null });
  }
  // A relation that another team holds stays there, and no page shows it without this task.
  for (const side of ["a", "b"]) {
    for (const { a, b } of await team.list<RelationRow>("relations", { [side]: id })) {
      await team.remove("relations", { a, b });
    }
  }
}

export async function textsOf(store: Entries, teamId: string, task: string): Promise<Texts> {
  const team = store.in(teamId);
  const { id } = await taskIn(team, task);
  const [[notes], comments] = await Promise.all([
    team.list<TextRow>("texts", { id }),
    team.list<CommentRow>("comments", { task_id: id }),
  ]);
  return { notes: notes?.text || null, comments: Object.fromEntries(comments.map((row) => [row.id, row.text ?? ""])) };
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
  await Promise.all([taskIn(store.in(one.team), one.id), taskIn(store.in(other.team), other.id)]);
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
  const team = store.in(teamId);
  const { id } = await taskIn(team, task);
  const row = { id: newId(body.id), task_id: id, text: text(body.text, "text") };
  await team.add("comments", { ...row, created_at: new Date().toISOString() });
}

/** Starkeep checks the rule: the author and the team's owner delete a comment, and nobody else. */
export const deleteComment = (store: Entries, team: string, id: string) =>
  store.in(team).remove("comments", { id }).catch((err: unknown) => {
    if (!(err instanceof Refusal && err.reason === "not-author")) throw err;
    throw new Refusal(403, "Only the author or the team's owner can delete this");
  });

type Body = Record<string, unknown>;

/**
 * Everything that the page shows, without the long texts. It reads and never writes.
 * {@link toSettle} says what is left to create and to number.
 */
export async function everything(store: Entries, me: string): Promise<Everything> {
  // Two questions at a time: a cloud runs few functions at once, and other people load too.
  const [places, users] = await Promise.all([store.teams(), store.people()]);
  const [abouts, allTasks] = await Promise.all([
    store.listAll<AboutRow>("teams"),
    store.listAll<TaskRow>("tasks"),
  ]);
  const [comments, numbers] = await Promise.all([
    store.listAll<CommentRow>("comments"),
    store.listAll<NumberRow>("numbers"),
  ]);
  const [relations, attachments] = await Promise.all([
    store.listAll<RelationRow>("relations"),
    store.listAll<Attachment>("attachments"),
  ]);
  const projects = await store.listAll<Omit<Project, "team_id">>("projects");

  const aboutOf = new Map<string, AboutRow>(abouts.map((about) => [about.group_id, about]));
  const teams = places.map(({ id, can, owner, people }): Team => {
    const about = aboutOf.get(id);
    const name = about?.name.trim() || NO_NAME;
    const code = about && CODE.test(about.code) ? about.code : codeFrom(name);
    const members = people.map((person) => ({ person: person.id, canWrite: person.can === "write" }));
    return { id, name, code, owner, access: can, members, statuses: parsed(about?.statuses), unfinished: !about };
  });

  const tasks = oneForEachId(allTasks, new Map(teams.map((team) => [team.id, team])));
  const teamOf = new Map(tasks.map((task) => [task.id, task.group_id]));
  /** Whether the page shows the task that this entry of a team names. */
  const isShown = (entry: InTeam<{ task_id: string }>) => teamOf.get(entry.task_id) === entry.group_id;

  const projectsOf = Map.groupBy(projects, (project) => project.group_id);
  const readersOf = new Map(teams.map(({ id, owner, members }) => [id, [owner, ...members.map(({ person }) => person)]]));

  const numberOf = new Map(numbers.filter(isShown).map((row) => [row.task_id, row.number]));
  const canWrite = new Set(teams.filter(({ access }) => access !== "read").map(({ id }) => id));
  const seenComments = comments.filter((comment) => comment.text !== null && isShown(comment)).sort(byAge);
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
    tasks: tasks.map(({ id, group_id, title, status, assignee, project_id, parent_id, created_at }) => ({
      id,
      team_id: group_id,
      title,
      status,
      // A person who left the team, and a project or a parent that somebody deleted, count as none.
      assignee: assignee !== null && readersOf.get(group_id)!.includes(assignee) ? assignee : null,
      project_id: projectsOf.get(group_id)?.some((project) => project.id === project_id) ? project_id : null,
      parent_id: parent_id !== null && teamOf.get(parent_id) === group_id ? parent_id : null,
      created_at,
      number: numberOf.get(id) ?? null,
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
  };
}

/** What the server has to create and to number, or null. Everything else of a team shows without it. */
export function toSettle({ teams, tasks }: Pick<Everything, "teams" | "tasks">): Settle | null {
  const own = teams.filter(({ access }) => access === "owner");
  const canWrite = new Set(teams.filter(({ access }) => access !== "read").map(({ id }) => id));
  const unnumbered = tasks.filter((task) => task.number === null && canWrite.has(task.team_id)).slice(0, MAX_NUMBERS);
  const settle: Settle = {
    first: own.length === 0,
    unfinished: own.some((team) => team.unfinished),
    tasks: Object.fromEntries(
      [...Map.groupBy(unnumbered, (task) => task.team_id)].map(([team, theirs]) => [team, theirs.map(({ id }) => id)]),
    ),
  };
  return settle.first || settle.unfinished || unnumbered.length > 0 ? settle : null;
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

const putNotes = (team: TeamEntries, task: string, notes: string | null) =>
  team.put("texts", { id: task, task_id: task, text: notes ?? "" });

/** One request numbers at most this many tasks, so it answers in time. The next one goes on. */
export const MAX_NUMBERS = 50;
const NUMBER_ATTEMPTS = 30;

/**
 * Gives each of these tasks the next number of the team. Two people can ask for
 * the same number at once, and the cloud then adds one entry and answers the
 * other person that the number is taken. The entry stays when its task goes, so
 * no number comes back. It reads the numbers and nothing else.
 */
export async function numberTasks(team: TeamEntries, taskIds: string[]): Promise<Map<string, number>> {
  const given = new Map<string, number>();
  let rows = await team.list<NumberRow>("numbers");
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
      if ((await team.add("numbers", row)).added) rows.push(row);
      else rows = await team.list<NumberRow>("numbers");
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

export async function taskIn(team: TeamEntries, id: string): Promise<TaskRow> {
  const [task] = await team.list<TaskRow>("tasks", { id });
  if (!task) throw new Refusal(404, "Not found");
  return task;
}

/** The team with its people and the right of the person who asks. */
async function placeIn(store: Entries, teamId: string) {
  const place = (await store.teams()).find(({ id }) => id === teamId);
  if (!place) throw new Refusal(404, "Not found");
  return place;
}

/** Which of these teams hold the relation. Both can, when two people add it at the same moment. */
async function holdersOf(store: Entries, pair: Relation, teams: string[]): Promise<string[]> {
  const holds = async (id: string) => (await store.in(id).list("relations", { ...pair })).length > 0;
  const each = await Promise.all([...new Set(teams)].map(async (id) => ((await holds(id)) ? [id] : [])));
  return each.flat();
}

/** The fields of a task that the body names, checked. Other fields of the body count for nothing. */
async function taskChange(
  store: Entries,
  team: TeamEntries,
  teamId: string,
  taskId: string,
  body: Record<string, unknown>,
): Promise<{ fields: Omit<TaskChange, "notes">; notes?: string | null }> {
  const fields: Omit<TaskChange, "notes"> = {};
  const long = "notes" in body ? { notes: body.notes === null ? null : text(body.notes, "notes") } : {};
  if ("title" in body) fields.title = text(body.title, "title");
  if ("status" in body) {
    const status = (await statusesOf(team)).list.find((s) => s.id === body.status);
    if (!status) throw new Refusal(400, "Unknown status");
    fields.status = status.id;
  }
  if ("assignee" in body) {
    const { assignee } = body;
    if (assignee !== null) {
      const { owner, people } = await placeIn(store, teamId);
      if (typeof assignee !== "string" || ![owner, ...people.map(({ id }) => id)].includes(assignee)) {
        throw new Refusal(400, "This person cannot read the team");
      }
    }
    fields.assignee = assignee as string | null;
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

/** The statuses of a team. A value that Todo cannot read counts as the default ones. */
function parsed(json: string | null | undefined): Statuses {
  if (!json) return DEFAULT_STATUSES;
  try {
    const stored = JSON.parse(json) as Body;
    return { ...sentStatuses(stored), removed: statusList(stored.removed) };
  } catch {
    return DEFAULT_STATUSES;
  }
}

const statusesOf = async (team: TeamEntries): Promise<Statuses> =>
  parsed((await team.list<AboutRow>("teams", { id: ABOUT }))[0]?.statuses);

function sentStatuses(body: Body): Omit<Statuses, "removed"> {
  const list = statusList(body.list);
  if (list.length > MAX_STATUSES) throw new Refusal(400, `A team has at most ${MAX_STATUSES} statuses`);
  if (new Set(list.map((status) => status.id)).size < list.length) throw new Refusal(400, "The ID is not valid");
  if (!list.some((status) => status.done)) throw new Refusal(400, "One status has to count as done");
  const start = list.find((status) => status.id === body.start && !status.done);
  if (!start) throw new Refusal(400, "New tasks need a status that does not count as done");
  return { list, start: start.id };
}

const statusList = (value: unknown): Status[] =>
  (Array.isArray(value) ? value : []).map((entry: unknown): Status => {
    const { id, name, done } = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
    if (typeof id !== "string" || !/^[a-z0-9-]{1,40}$/.test(id)) throw new Refusal(400, "The ID is not valid");
    return { id, name: text(name, "name").slice(0, 60), done: done === true };
  });

export function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Refusal(400, `The ${field} is empty`);
  return value.trim();
}

export function newId(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new Refusal(400, "The ID is not valid");
  return value;
}
