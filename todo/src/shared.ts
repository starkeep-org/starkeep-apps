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

/** The IDs `todo`, `doing` and `done` belong to tasks from before projects had their own statuses. */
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

export interface Project {
  id: string;
  name: string;
  owner: string;
  access: "owner" | "write" | "read";
  /** Everybody with access besides the owner. */
  members: { person: string; canWrite: boolean }[];
  statuses: Statuses;
}

export interface Task {
  id: string;
  project_id: string;
  title: string;
  notes: string | null;
  /** The ID of one of the project's statuses. */
  status: string;
  assignee: string | null;
  /** The task that this one is a part of, in the same project. */
  parent_id: string | null;
  created_at: string;
}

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
  text: string;
  created_at: string;
  created_by: string;
}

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
}

export type TaskChange = Partial<Pick<Task, "title" | "notes" | "status" | "assignee" | "parent_id">>;
