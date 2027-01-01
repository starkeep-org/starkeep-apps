import { Refusal } from "./entries";
import { copy, whenFilled, type Copy } from "./offline";
import * as work from "./work";
import { ATTACHMENT_TYPES, MARKDOWN, PERSON_HEADER, type Everything, type Found, type Statuses, type Task, type TaskChange, type Texts } from "./shared";

const base = import.meta.env.BASE_URL.replace(/\/+$/, "");

/** An answer of the server that is no success. `status` 401 means that the session ended. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The person whose tasks the page shows. Another person can sign in in another tab. */
let shownPerson: string | null = null;
export const showPerson = (person: string): void => void (shownPerson = person);

const WAITS_MS = [500, 1500, 3000];
let refreshing: Promise<boolean> | null = null;

/** Trades the long session for a new token, which ends after about an hour. */
function refresh(): Promise<boolean> {
  refreshing ??= fetch(`${base}/api/session/refresh`, { method: "POST" })
    .then(async (res) => res.ok && ((await res.json()) as { signedIn?: boolean }).signedIn === true)
    .finally(() => (refreshing = null));
  return refreshing;
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  let refreshed = false;
  for (let attempt = 0; ; ) {
    const res = await fetch(`${base}/api/${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(shownPerson && method !== "GET" ? { [PERSON_HEADER]: shownPerson } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const answer = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (res.ok && answer !== null) return answer;
    // The gateway answers an ended token with 403 and no `error`, which each refusal of the server has.
    if (res.status === 401 || (res.status === 403 && !answer?.error)) {
      if (!refreshed && (await refresh())) {
        refreshed = true;
        continue;
      }
      throw new Refused(401, "You are signed out.");
    }
    // Without an `error`, the gateway answered for a busy cloud, and the server never ran.
    const wait = (res.status === 503 || res.status === 429) && !answer?.error ? WAITS_MS[attempt++] : undefined;
    if (wait === undefined) throw new Refused(res.status, answer?.error ?? `Starkeep answered ${res.status}.`);
    await new Promise((done) => setTimeout(done, wait * (0.5 + Math.random())));
  }
}

export const signInUrl = `${base}/sign-in`;

/** Ends the session here and on the platform's sign-in page. */
export async function signOut(): Promise<void> {
  const res = await fetch(`${base}/api/session/sign-out`, { method: "POST" });
  const { signOutUrl } = (await res.json()) as { signOutUrl?: string };
  location.assign(signOutUrl ?? signInUrl);
}

const id = encodeURIComponent;

/** A task as its address names it. The server looks for the task in this project alone. */
type TaskIn = Pick<Task, "id" | "project_id">;
const at = (task: TaskIn) => `projects/${id(task.project_id)}/tasks/${id(task.id)}`;

const server = {
  all: () => send<Everything>("GET", "all"),
  textsOf: (task: TaskIn) => send<Texts>("GET", `${at(task)}/texts`),
  find: (query: string) => send<Found>("GET", `find?q=${id(query)}`),
  addProject: (project: { id: string; name: string }) => send("POST", "projects", project),
  renameProject: (project: string, name: string) => send("PATCH", `projects/${id(project)}`, { name }),
  setCode: (project: string, code: string) => send("PUT", `projects/${id(project)}/code`, { code }),
  setStatuses: (project: string, statuses: Statuses) => send("PUT", `projects/${id(project)}/statuses`, statuses),
  deleteProject: (project: string) => send("DELETE", `projects/${id(project)}`),
  setMember: (project: string, person: string, canWrite: boolean) =>
    send("PUT", `projects/${id(project)}/members/${id(person)}`, { canWrite }),
  removeMember: (project: string, person: string) =>
    send("DELETE", `projects/${id(project)}/members/${id(person)}`),
  addTask: (project: string, task: { id: string; title: string; parent_id?: string }) =>
    send("POST", `projects/${id(project)}/tasks`, task),
  changeTask: (task: TaskIn, change: TaskChange) => send("PATCH", at(task), change),
  deleteTask: (task: TaskIn) => send("DELETE", at(task)),
  relate: (task: TaskIn, other: TaskIn) => send("PUT", `${at(task)}/relations/${id(other.project_id)}/${id(other.id)}`),
  unrelate: (task: TaskIn, other: TaskIn) =>
    send("DELETE", `${at(task)}/relations/${id(other.project_id)}/${id(other.id)}`),
  addComment: (task: TaskIn, comment: { id: string; text: string }) => send("POST", `${at(task)}/comments`, comment),
  filesOf: (task: TaskIn) => send<{ links: Record<string, string> }>("GET", `${at(task)}/files`),
  /** The page sends the bytes to Starkeep, and then tells the server about them. */
  addAttachment: async (task: TaskIn, file: File) => {
    const type = /\.(md|markdown)$/i.test(file.name) ? MARKDOWN : file.type;
    if (!ATTACHMENT_TYPES.includes(type)) throw new Refused(400, "Only images and Markdown files.");
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const started = await send<{ id: string; upload: { url: string; headers: Record<string, string> } }>(
      "POST",
      `${at(task)}/uploads`,
      { type, size: file.size, hash },
    );
    const { url, headers } = started.upload;
    const res = await fetch(url, { method: "PUT", headers, body: file });
    if (!res.ok) throw new Refused(res.status, "The upload failed. Try again.");
    await send("POST", `${at(task)}/attachments`, { id: started.id, name: file.name });
  },
  deleteAttachment: (project: string, attachment: string) =>
    send("DELETE", `projects/${id(project)}/attachments/${id(attachment)}`),
  deleteComment: (project: string, comment: string) =>
    send("DELETE", `projects/${id(project)}/comments/${id(comment)}`),
};

/** The work on the copy, with a refusal in the form of the server's. */
async function onCopy<T>(run: () => Promise<T>): Promise<T> {
  return run().catch((err: unknown) => {
    throw err instanceof Refusal ? new Refused(err.status, err.message) : err;
  });
}

/** A call that only the server does. The cloud has to know the page's changes before it, and the copy the result after it. */
const ofServer =
  <A extends unknown[], T>(run: (...args: A) => Promise<T>) =>
  async (...args: A): Promise<T> => {
    const local = await copy;
    try {
      if (local && local.waiting() > 0) await local.sync();
      const answer = await run(...args);
      if (local) await local.sync();
      return answer;
    } catch (err) {
      if (local && err instanceof TypeError) throw new Refused(0, "This needs a connection.");
      throw err;
    }
  };

/** Works on the copy, or on the server in a browser that keeps none. */
const here =
  <A extends unknown[], T>(onPage: (local: Copy, ...args: A) => Promise<T>, online: (...args: A) => Promise<T>) =>
  async (...args: A): Promise<T> => {
    const local = await copy;
    return local ? onCopy(() => onPage(local, ...args)) : online(...args);
  };

const place = (task: TaskIn) => ({ project: task.project_id, id: task.id });

export const api: typeof server = {
  all: here(async ({ entries, me }) => whenFilled(() => work.everything(entries, me)), server.all),
  textsOf: here(({ entries }, task) => work.textsOf(entries, task.project_id, task.id), server.textsOf),
  find: here(({ entries }, query) => work.find(entries, query), server.find),
  renameProject: here(({ entries }, project, name) => work.renameProject(entries, project, name), server.renameProject),
  setCode: here(({ entries, me }, project, code) => work.setCode(entries, project, me, code), server.setCode),
  setStatuses: here(({ entries }, project, next) => work.setStatuses(entries, project, { ...next }), server.setStatuses),
  addTask: here(({ entries }, project, task) => work.addTask(entries, project, task), server.addTask),
  changeTask: here(({ entries }, task, change) => work.changeTask(entries, task.project_id, task.id, change), server.changeTask),
  deleteTask: here(({ entries, me }, task) => work.deleteTask(entries, task.project_id, me, task.id), server.deleteTask),
  relate: here(({ entries }, task, other) => work.relate(entries, place(task), place(other)), server.relate),
  unrelate: here(({ entries }, task, other) => work.unrelate(entries, place(task), place(other)), server.unrelate),
  addComment: here(({ entries }, task, comment) => work.addComment(entries, task.project_id, task.id, comment), server.addComment),
  deleteComment: here(({ entries }, project, comment) => work.deleteComment(entries, project, comment), server.deleteComment),
  addProject: ofServer(server.addProject),
  deleteProject: ofServer(server.deleteProject),
  setMember: ofServer(server.setMember),
  removeMember: ofServer(server.removeMember),
  filesOf: server.filesOf,
  addAttachment: ofServer(server.addAttachment),
  deleteAttachment: ofServer(server.deleteAttachment),
};

let settling = false;
/** What the last failed attempt was for, so a page at rest asks once. */
let settledFor = "";

/** Lets the cloud number the new tasks and add a first project, once no change waits. */
export async function settle(all: Everything): Promise<void> {
  const local = await copy;
  if (!local || settling || local.waiting() > 0) return;
  const canWrite = new Set(all.projects.filter(({ access }) => access !== "read").map(({ id: project }) => project));
  const unnumbered = all.tasks.filter((task) => task.number === null && canWrite.has(task.project_id));
  const needed = [...unnumbered.map((task) => task.id), ...(all.projects.some((p) => p.access === "owner") ? [] : ["first"])].join(" ");
  if (needed === "" || needed === settledFor) return;
  settling = true;
  settledFor = needed;
  try {
    await send("POST", "settle");
    await local.sync();
  } catch {
    settledFor = "";
  } finally {
    settling = false;
  }
}
