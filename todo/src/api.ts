import { ATTACHMENT_TYPES, MARKDOWN, PERSON_HEADER, type Everything, type Found, type Statuses, type TaskChange, type Texts } from "./shared";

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

export const api = {
  all: () => send<Everything>("GET", "all"),
  textsOf: (task: string) => send<Texts>("GET", `tasks/${id(task)}/texts`),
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
  changeTask: (task: string, change: TaskChange) => send("PATCH", `tasks/${id(task)}`, change),
  deleteTask: (task: string) => send("DELETE", `tasks/${id(task)}`),
  relate: (task: string, other: string) => send("PUT", `tasks/${id(task)}/relations/${id(other)}`),
  unrelate: (task: string, other: string) => send("DELETE", `tasks/${id(task)}/relations/${id(other)}`),
  addComment: (task: string, comment: { id: string; text: string }) =>
    send("POST", `tasks/${id(task)}/comments`, comment),
  filesOf: (task: string) => send<{ links: Record<string, string> }>("GET", `tasks/${id(task)}/files`),
  /** The page sends the bytes to Starkeep, and then tells the server about them. */
  addAttachment: async (task: string, file: File) => {
    const type = /\.(md|markdown)$/i.test(file.name) ? MARKDOWN : file.type;
    if (!ATTACHMENT_TYPES.includes(type)) throw new Refused(400, "Only images and Markdown files.");
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const started = await send<{ id: string; upload: { url: string; headers: Record<string, string> } }>(
      "POST",
      `tasks/${id(task)}/uploads`,
      { type, size: file.size, hash },
    );
    const { url, headers } = started.upload;
    const res = await fetch(url, { method: "PUT", headers, body: file });
    if (!res.ok) throw new Refused(res.status, "The upload failed. Try again.");
    await send("POST", `tasks/${id(task)}/attachments`, { id: started.id, name: file.name });
  },
  deleteAttachment: (attachment: string) => send("DELETE", `attachments/${id(attachment)}`),
  deleteComment: (comment: string) => send("DELETE", `comments/${id(comment)}`),
};
