/** What the server and the page exchange. */
export type Status = "todo" | "doing" | "done";
export const STATUSES: readonly Status[] = ["todo", "doing", "done"];

export interface Project {
  id: string;
  name: string;
  owner: string;
  access: "owner" | "write" | "read";
  /** Everybody with access besides the owner. */
  members: { person: string; canWrite: boolean }[];
}

export interface Task {
  id: string;
  project_id: string;
  title: string;
  notes: string | null;
  status: Status;
  assignee: string | null;
  created_at: string;
}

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
  comments: Comment[];
}

export type TaskChange = Partial<Pick<Task, "title" | "notes" | "status" | "assignee">>;
