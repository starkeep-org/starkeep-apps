/** Opens the browser's copy for the signed-in person, and asks Todo's server for what needs a connection. */
import { openOfflineData, registerShellWorker, type OfflineManifest } from "@starkeep/app-client/browser";
import workerUrl from "@starkeep/app-client/browser/worker?worker&url";
import manifest from "../starkeep.manifest.json" with { type: "json" };
import { apiFor, type Api } from "./api";
import { NoConnection, Refusal } from "./entries";
import { PERSON_HEADER } from "./shared";

const base = import.meta.env.BASE_URL.replace(/\/+$/, "");
export const signInUrl = `${base}/sign-in`;
let leaving = false;
/** Whether this tab signs the person out, and then picks the next address itself. */
let signingOut = false;
/** Whether Todo itself closes the page, as after the end of the session. */
export const isLeaving = (): boolean => leaving;
/** The page leaves, so nothing after this runs. */
const goTo = (address: string): Promise<never> => {
  leaving = true;
  location.assign(address);
  return new Promise(() => {});
};

void registerShellWorker({ basePath: base });
/** The client of the browser's copy. Starkeep syncs it at an opening, at a return and after a change. */
export const copy = await openOfflineData({
  manifest: manifest as unknown as OfflineManifest,
  basePath: base,
  proxyPath: "api/local-data",
  workerUrl: new URL(workerUrl, location.href),
});

/** The person whose tasks the page shows. Another person can sign in in another tab. */
let me: string | null = null;

const noAnswer = (): never => {
  throw new NoConnection("Starkeep did not answer.");
};

let refreshing: Promise<boolean> | null = null;
/** Trades the long session for a new token, which ends after about an hour. Answers false when the session ended. */
function refresh(): Promise<boolean> {
  refreshing ??= fetch(`${base}/api/session/refresh`, { method: "POST" })
    // During an outage of the sign-in service, nobody knows whether the session ended.
    .then((res) => (res.ok ? true : res.status === 401 ? false : noAnswer()), noAnswer)
    .finally(() => (refreshing = null));
  return refreshing;
}

const errorIn = async (res: Response) => ((await res.clone().json().catch(() => null)) as { error?: string } | null)?.error;

/** One request for the person, and once more after the token ended. */
async function asPerson(ask: (init: RequestInit) => Promise<Response>, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (me) headers.set(PERSON_HEADER, me);
  const askNow = () => ask({ ...init, headers }).catch(noAnswer);
  const res = await askNow();
  // The gateway answers an ended token with 403 and no `error`, which each refusal of the server has.
  const ended = res.status === 401 || (res.status === 403 && !(await errorIn(res)));
  if (!ended) return res;
  if (await refresh()) return askNow();
  return Response.json({ error: "You are signed out." }, { status: 401 });
}

const WAITS_MS = [500, 1500, 3000];

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  for (let attempt = 0; ; ) {
    const res = await asPerson((init) => fetch(`${base}/api/${path}`, init), {
      method,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    const error = await errorIn(res);
    if (res.ok) return (await res.json()) as T;
    // Without an `error`, the gateway answered for a busy cloud, and the server never ran.
    const wait = (res.status === 503 || res.status === 429) && !error ? WAITS_MS[attempt++] : undefined;
    if (wait === undefined) throw new Refusal(res.status, error ?? `Starkeep answered ${res.status}.`);
    await new Promise((done) => setTimeout(done, wait * (0.5 + Math.random())));
  }
}

/** The ID of the signed-in person, or null without one. The cloud answers 401 before Todo's server runs, and the server names nobody. */
const personNow = () =>
  send<{ userId?: string }>("GET", "session").then(
    ({ userId }) => userId ?? null,
    (err: unknown) => {
      if (err instanceof Refusal && err.status === 401) return null;
      throw err;
    },
  );

/** The signed-in person with the calls for them. Without a person, the page goes to the sign-in. */
export async function openPage(): Promise<{ me: string; api: Api }> {
  await copy.ready;
  const leaveIfSignedOut = () => void (copy.status === "signed-out" && goTo(signInUrl));
  copy.onChange(leaveIfSignedOut);
  leaveIfSignedOut();
  me = copy.userId ?? (await personNow()) ?? (await goTo(signInUrl));
  // A sign-out in another tab deletes the browser's copy, and this page must not keep the teams either.
  let hadCopy = false;
  const leaveWithCopy = async () => {
    const hasCopy = copy.status !== "online-only" && copy.status !== "storage-unavailable";
    const lostCopy = hadCopy && !hasCopy;
    hadCopy = hasCopy;
    if (!lostCopy || signingOut) return;
    if ((await personNow().catch(() => me)) !== me) void goTo(signInUrl);
  };
  copy.onChange(() => void leaveWithCopy());
  void leaveWithCopy();
  const api = apiFor({
    me,
    copy: { fetch: (path, init) => asPerson((headed) => copy.fetch(path, headed), init) },
    send,
    waiting: () => copy.pendingChanges(),
    sync: () => copy.sync(),
  });
  return { me, api };
}

/** Signs the person out. Otherwise it answers with the text for the person, or with how many changes the cloud did not take. */
export async function signOut(discardPending: boolean): Promise<string | number> {
  signingOut = true;
  const { wiped, pending, refused, signOutUrl } = await copy.signOut({ discardPending }).finally(() => (signingOut = false));
  if (wiped) return goTo(signOutUrl ?? signInUrl);
  if (refused) return "You need a connection to sign out.";
  return pending > 0 && !discardPending ? pending : "The sign-out did not finish. Try again.";
}
