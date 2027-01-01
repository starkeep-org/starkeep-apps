import { ATTACHMENT_TYPES, MARKDOWN, PERSON_HEADER, type Everything, type Found, type Project, type Settle, type Settled, type Statuses, type Task, type TaskChange, type Texts } from "./shared";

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

/** A task as its address names it. The server looks for the task in this team alone. */
type TaskIn = Pick<Task, "id" | "team_id">;
const at = (task: TaskIn) => `teams/${id(task.team_id)}/tasks/${id(task.id)}`;

export const api = {
  all: () => send<Everything>("GET", "all"),
  settle: (missing: Settle) => send<Settled>("POST", "settle", missing),
  textsOf: (task: TaskIn) => send<Texts>("GET", `${at(task)}/texts`),
  find: (query: string) => send<Found>("GET", `find?q=${id(query)}`),
  addTeam: (team: { id: string; name: string }) => send("POST", "teams", team),
  renameTeam: (team: string, name: string) => send("PATCH", `teams/${id(team)}`, { name }),
  setCode: (team: string, code: string) => send("PUT", `teams/${id(team)}/code`, { code }),
  setStatuses: (team: string, statuses: Statuses) => send("PUT", `teams/${id(team)}/statuses`, statuses),
  deleteTeam: (team: string) => send("DELETE", `teams/${id(team)}`),
  setMember: (team: string, person: string, canWrite: boolean) =>
    send("PUT", `teams/${id(team)}/members/${id(person)}`, { canWrite }),
  removeMember: (team: string, person: string) =>
    send("DELETE", `teams/${id(team)}/members/${id(person)}`),
  addProject: ({ team_id, ...project }: Project) => send("POST", `teams/${id(team_id)}/projects`, project),
  renameProject: (project: Project, name: string) =>
    send("PATCH", `teams/${id(project.team_id)}/projects/${id(project.id)}`, { name }),
  deleteProject: (project: Project) => send("DELETE", `teams/${id(project.team_id)}/projects/${id(project.id)}`),
  addTask: (team: string, task: { id: string; title: string } & TaskChange) =>
    send("POST", `teams/${id(team)}/tasks`, task),
  changeTask: (task: TaskIn, change: TaskChange) => send("PATCH", at(task), change),
  deleteTask: (task: TaskIn) => send("DELETE", at(task)),
  relate: (task: TaskIn, other: TaskIn) => send("PUT", `${at(task)}/relations/${id(other.team_id)}/${id(other.id)}`),
  unrelate: (task: TaskIn, other: TaskIn) =>
    send("DELETE", `${at(task)}/relations/${id(other.team_id)}/${id(other.id)}`),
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
  deleteAttachment: (team: string, attachment: string) =>
    send("DELETE", `teams/${id(team)}/attachments/${id(attachment)}`),
  deleteComment: (team: string, comment: string) =>
    send("DELETE", `teams/${id(team)}/comments/${id(comment)}`),
};
