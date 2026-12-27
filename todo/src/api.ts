import type { Everything, TaskChange } from "./shared";

const base = import.meta.env.BASE_URL.replace(/\/+$/, "");

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base}/api/${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const answer = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || answer === null) throw new Error(answer?.error ?? `Error ${res.status}`);
  return answer;
}

const id = encodeURIComponent;

export const api = {
  all: () => send<Everything>("GET", "all"),
  addProject: (project: { id: string; name: string }) => send("POST", "projects", project),
  renameProject: (project: string, name: string) => send("PATCH", `projects/${id(project)}`, { name }),
  deleteProject: (project: string) => send("DELETE", `projects/${id(project)}`),
  setMember: (project: string, person: string, canWrite: boolean) =>
    send("PUT", `projects/${id(project)}/members/${id(person)}`, { canWrite }),
  removeMember: (project: string, person: string) =>
    send("DELETE", `projects/${id(project)}/members/${id(person)}`),
  addTask: (project: string, task: { id: string; title: string }) =>
    send("POST", `projects/${id(project)}/tasks`, task),
  changeTask: (task: string, change: TaskChange) => send("PATCH", `tasks/${id(task)}`, change),
  deleteTask: (task: string) => send("DELETE", `tasks/${id(task)}`),
  addComment: (task: string, comment: { id: string; text: string }) =>
    send("POST", `tasks/${id(task)}/comments`, comment),
  deleteComment: (comment: string) => send("DELETE", `comments/${id(comment)}`),
};
