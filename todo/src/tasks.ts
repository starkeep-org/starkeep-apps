import type { OfflineData } from "@starkeep/app-client/browser";

export type Status = "todo" | "doing" | "done";

export interface Task {
  id: string;
  title: string;
  notes: string | null;
  status: Status;
  /** A calendar day, `YYYY-MM-DD`, without a time zone. */
  due: string | null;
  created_at: string;
}

export type TaskChange = Partial<Pick<Task, "title" | "notes" | "status" | "due">>;

const TABLE = "app-data/db/tasks";

async function checked(res: Response): Promise<Response> {
  if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
  return res;
}

export async function listTasks(data: OfflineData): Promise<Task[]> {
  const tasks: Task[] = [];
  let token: string | null = null;
  do {
    const query = new URLSearchParams({
      select: "id,title,notes,status,due,created_at",
      order: JSON.stringify([{ col: "due" }, { col: "created_at" }, { col: "id" }]),
      limit: "500",
    });
    if (token) query.set("page_token", token);
    const page = (await (await checked(await data.fetch(`${TABLE}?${query}`))).json()) as {
      rows: Task[];
      page_token: string | null;
    };
    tasks.push(...page.rows);
    token = page.page_token;
  } while (token);
  return tasks;
}

export async function addTask(
  data: OfflineData,
  task: Pick<Task, "title"> & TaskChange,
): Promise<string> {
  const id = crypto.randomUUID();
  const row: Task = {
    id,
    notes: null,
    status: "todo",
    due: null,
    created_at: new Date().toISOString(),
    ...task,
  };
  await checked(await data.fetch(TABLE, { method: "POST", body: JSON.stringify({ row }) }));
  return id;
}

/** Names only the changed fields, so another device's change of another field stays. */
export async function changeTask(data: OfflineData, id: string, patch: TaskChange): Promise<void> {
  const res = await data.fetch(TABLE, {
    method: "PATCH",
    body: JSON.stringify({ where: { id }, patch }),
  });
  // Another device deleted the task meanwhile.
  if (res.status !== 404) await checked(res);
}

export async function deleteTask(data: OfflineData, id: string): Promise<void> {
  const res = await data.fetch(TABLE, { method: "DELETE", body: JSON.stringify({ where: { id } }) });
  if (res.status !== 404) await checked(res);
}

const dayOf = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

export function dayFromNow(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return dayOf(date);
}

export function dueLabel(due: string): { text: string; late: boolean } {
  const today = dayFromNow(0);
  const late = due < today;
  if (due === today) return { text: "Today", late };
  if (due === dayFromNow(1)) return { text: "Tomorrow", late };
  if (due === dayFromNow(-1)) return { text: "Yesterday", late };
  const [y, m, d] = due.split("-").map(Number) as [number, number, number];
  const text = new Date(y, m - 1, d).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(y === new Date().getFullYear() ? {} : { year: "numeric" }),
  });
  return { text, late };
}
