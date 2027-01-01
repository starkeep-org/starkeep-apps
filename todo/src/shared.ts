/** What the server and the page exchange. */
export interface Status {
  id: string;
  name: string;
  /** Whether a task with this status is finished. */
  done: boolean;
}

/** The statuses of a team, in the order that its owner gave them. */
export interface Statuses {
  list: Status[];
  /** The status of a new task, which is never a finished one. */
  start: string;
  /** Statuses that the owner removed. No task can get one, and a task that has one keeps its name and meaning. */
  removed: Status[];
}

export const DEFAULT_STATUSES: Statuses = {
  list: [
    { id: "backlog", name: "Backlog", done: false },
    { id: "blocked", name: "Blocked", done: false },
    { id: "todo", name: "Todo", done: false },
    { id: "doing", name: "In Progress", done: false },
    { id: "review", name: "In Review", done: false },
    { id: "done", name: "Done", done: true },
  ],
  start: "todo",
  removed: [],
};
export const MAX_STATUSES = 30;

/** The status of a task, also a removed one. A task with an unknown status shows the one of a new task. */
export function statusOf(statuses: Statuses, id: string): Status {
  const named = (wanted: string, from: Status[]) => from.find((status) => status.id === wanted);
  return named(id, statuses.list) ?? named(id, statuses.removed) ?? named(statuses.start, statuses.list) ?? statuses.list[0]!;
}

export interface Team {
  /** The ID of a group of Starkeep, which the team is. */
  id: string;
  name: string;
  /** The start of the IDs of its tasks, such as "MOVE" in "MOVE-12". */
  code: string;
  owner: string;
  access: "owner" | "write" | "read";
  /** Everybody with access besides the owner. */
  members: { person: string; canWrite: boolean }[];
  statuses: Statuses;
  /** Whether the creation stopped before the team got a name. `POST /api/settle` finishes it. */
  unfinished: boolean;
}

/** A collection of tasks inside one team. It decides nothing about access. */
export interface Project {
  id: string;
  team_id: string;
  name: string;
}

export interface Task {
  id: string;
  /** Counts up in the team. The cloud alone gives it, so a task that has not reached the cloud has none. */
  number: number | null;
  team_id: string;
  title: string;
  /** The ID of one of the team's statuses. */
  status: string;
  assignee: string | null;
  /** A project of the same team. */
  project_id: string | null;
  /** The task that this one is a part of, in the same team. */
  parent_id: string | null;
  created_at: string;
}

export const CODE = /^\p{L}[\p{L}\p{N}]{0,5}$/u;

/** The code of a team until its owner picks another one: the first letters of its words, or of its only word. */
export function codeFrom(name: string): string {
  const words = name.toLocaleUpperCase("en").match(/\p{L}[\p{L}\p{N}]*/gu) ?? [];
  const code = words.length > 1 ? words.map((word) => [...word][0]).slice(0, 4).join("") : [...(words[0] ?? "")].slice(0, 3).join("");
  return CODE.test(code) ? code : "TASK";
}

/** The last characters of the task's long ID, which stand in for the number while the task has none. */
export const shortIdOf = (task: Task): string => task.id.slice(-6);

export const labelOf = (team: Team | undefined, task: Task): string =>
  team && task.number !== null ? `${team.code}-${task.number}` : shortIdOf(task);

/** Two related tasks, with the lower ID first. The two may belong to different teams. */
export interface Relation {
  a: string;
  b: string;
}
/** With the team that keeps the relation. Only people who can write there remove it. */
export type KeptRelation = Relation & { team: string };
export const relationOf = (one: string, other: string): Relation =>
  one < other ? { a: one, b: other } : { a: other, b: one };

export interface Comment {
  id: string;
  task_id: string;
  created_at: string;
  created_by: string;
}

/** The long texts of one task. The page loads them with the open task, so a load of all tasks stays small. */
export interface Texts {
  notes: string | null;
  /** The text of each comment, by the comment's ID. */
  comments: Record<string, string>;
}

/** By team and task, for each word of the query in the notes or comments: the text around it. */
export type Found = Record<string, Record<string, Record<string, string>>>;

/** The header that names the person whose tasks the page shows. */
export const PERSON_HEADER = "x-todo-person";
export const OTHER_PERSON = "Another person signed in. Reload the page.";

export interface Attachment {
  /** The ID that Starkeep gave the file, so one file never belongs to two tasks. */
  id: string;
  task_id: string;
  name: string;
  type: string;
  size: number;
  created_at: string;
}

export const MARKDOWN = "text/markdown";
/** No SVG, because an SVG file can hold a script. */
export const ATTACHMENT_TYPES: readonly string[] = [MARKDOWN, "image/png", "image/jpeg", "image/gif", "image/webp"];
export const MAX_ATTACHMENT_MB = 25;

export interface Everything {
  me: string;
  /** The people who use the app, whom an owner can pick. */
  people: string[];
  names: Record<string, string>;
  teams: Team[];
  projects: Project[];
  tasks: Task[];
  /** Only the pairs whose two tasks this person can read. */
  relations: KeptRelation[];
  comments: Comment[];
  attachments: Attachment[];
}

export type TaskChange = Partial<Pick<Task, "title" | "status" | "assignee" | "project_id" | "parent_id">> & { notes?: string | null };

/** The body of `POST /api/settle`: what the page found missing. */
export interface Settle {
  /** Whether the person owns no team. Who deleted the first team does not get it back. */
  first: boolean;
  /** Whether a team of the person is without its name. */
  unfinished: boolean;
  /** The tasks without a number, by team. */
  tasks: Record<string, string[]>;
}
export interface Settled {
  /** Whether a team came or got a name, so the page reads again. */
  changed: boolean;
  /** The number of each named task, by team. */
  numbers: Record<string, Record<string, number>>;
}
