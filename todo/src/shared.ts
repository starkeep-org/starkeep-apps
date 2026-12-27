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

export interface Attachment {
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
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export interface Everything {
  me: string;
  /** The people who use the app, whom an owner can pick. */
  people: string[];
  names: Record<string, string>;
  projects: Project[];
  tasks: Task[];
  comments: Comment[];
  attachments: Attachment[];
}

export type TaskChange = Partial<Pick<Task, "title" | "notes" | "status" | "assignee">>;
