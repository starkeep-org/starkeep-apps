import { ATTACHMENT_TYPES, MARKDOWN, type Everything, type TaskChange } from "./shared";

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

export const fileUrl = (attachment: string) => `${base}/api/attachments/${id(attachment)}/file`;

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
  /** The page sends the bytes to the file store, and then tells the server about them. */
  addAttachment: async (task: string, file: File) => {
    const type = /\.(md|markdown)$/i.test(file.name) ? MARKDOWN : file.type;
    if (!ATTACHMENT_TYPES.includes(type)) throw new Error("Only images and Markdown files");
    const attachment = crypto.randomUUID();
    const { url } = await send<{ url: string }>("POST", `tasks/${id(task)}/uploads`, {
      id: attachment,
      type,
      size: file.size,
    });
    const res = await fetch(url, { method: "PUT", headers: { "content-type": type }, body: file });
    if (!res.ok) throw new Error(`The upload failed with ${res.status}`);
    await send("POST", `tasks/${id(task)}/attachments`, { id: attachment, name: file.name });
  },
  deleteAttachment: (attachment: string) => send("DELETE", `attachments/${id(attachment)}`),
  deleteComment: (comment: string) => send("DELETE", `comments/${id(comment)}`),
};
