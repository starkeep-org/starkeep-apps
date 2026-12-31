/** What the server and the page exchange. */
export interface Status {
  id: string;
  name: string;
  /** Whether a task with this status is finished. */
  done: boolean;
}

/** The statuses of a project, in the order that its owner gave them. */
export interface Statuses {
  list: Status[];
  /** The status of a new task, which is never a finished one. */
  start: string;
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
};
export const MAX_STATUSES = 30;

/** The status of a task. A task whose status was just removed shows the one of a new task. */
export function statusOf(statuses: Statuses, id: string): Status {
  const named = (wanted: string) => statuses.list.find((status) => status.id === wanted);
  return named(id) ?? named(statuses.start) ?? statuses.list[0]!;
}

/** A project is a group of Starkeep, and has the ID of its group. */
export const PROJECT_ID = /^set-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const newProjectId = (): string => `set-${crypto.randomUUID()}`;

export interface Project {
  id: string;
  name: string;
  /** The start of the IDs of its tasks, such as "MOVE" in "MOVE-12". */
  code: string;
  owner: string;
  access: "owner" | "write" | "read";
  /** Everybody with access besides the owner. */
  members: { person: string; canWrite: boolean }[];
  statuses: Statuses;
}

export interface Task {
  id: string;
  /** Counts up in the project. The cloud alone gives it, so a task that has not reached the cloud has none. */
  number: number | null;
  project_id: string;
  title: string;
  /** The ID of one of the project's statuses. */
  status: string;
  assignee: string | null;
  /** The task that this one is a part of, in the same project. */
  parent_id: string | null;
  created_at: string;
}

export const CODE = /^\p{L}[\p{L}\p{N}]{0,5}$/u;

/** The code of a project until its owner picks another one: the first letters of its words, or of its only word. */
export function codeFrom(name: string): string {
  const words = name.toLocaleUpperCase("en").match(/\p{L}[\p{L}\p{N}]*/gu) ?? [];
  const code = words.length > 1 ? words.map((word) => [...word][0]).slice(0, 4).join("") : [...(words[0] ?? "")].slice(0, 3).join("");
  return CODE.test(code) ? code : "TASK";
}

/** The last characters of the task's long ID, which stand in for the number while the task has none. */
export const shortIdOf = (task: Task): string => task.id.slice(-6);

export const labelOf = (project: Project | undefined, task: Task): string =>
  project && task.number !== null ? `${project.code}-${task.number}` : shortIdOf(task);

/** Two related tasks, with the lower ID first. The two may belong to different projects. */
export interface Relation {
  a: string;
  b: string;
}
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

/** By project and task, for each word of the query in the notes or comments: the text around it. */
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
  projects: Project[];
  tasks: Task[];
  /** Only the pairs whose two tasks this person can read. */
  relations: Relation[];
  comments: Comment[];
  attachments: Attachment[];
}

export type TaskChange = Partial<Pick<Task, "title" | "status" | "assignee" | "parent_id">> & { notes?: string | null };
