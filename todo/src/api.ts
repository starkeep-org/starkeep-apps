import type { Everything, Statuses, TaskChange } from "./shared";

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
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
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
  deleteComment: (comment: string) => send("DELETE", `comments/${id(comment)}`),
};
