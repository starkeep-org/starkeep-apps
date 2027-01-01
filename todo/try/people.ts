/** The people of the try, Todo's server for each of them, and what the page does for a person. */
import { SESSION_COOKIE } from "@starkeep/app-client/auth";
import { createApp } from "../src/server/app";
import { apiFor, type Api } from "../src/api";
import { Refusal } from "../src/entries";
import manifest from "../starkeep.manifest.json" with { type: "json" };
import { openCloud, type Cloud } from "./cloud";

export const PEOPLE = [
  { name: "Sam", id: "11111111-1111-4111-8111-111111111111" },
  { name: "Kim", id: "22222222-2222-4222-8222-222222222222" },
  { name: "Alex", id: "33333333-3333-4333-8333-333333333333" },
  { name: "Robin", id: "44444444-4444-4444-8444-444444444444" },
] as const;

export type Name = (typeof PEOPLE)[number]["name"];
export const idOf = (name: Name): string => PEOPLE.find((person) => person.name === name)!.id;

export let cloud: Cloud;
/** The storage of files, as a link names it. */
export const STORAGE = "https://fake-bucket.s3.us-east-1.amazonaws.com";

/** Opens the cloud of this process. Requests to this computer still go out, and no others. */
export async function startCloud(): Promise<void> {
  const network = globalThis.fetch;
  cloud = await openCloud(PEOPLE);
  const inProcess = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return network(input, init);
    return url.origin === STORAGE ? cloud.follow(url, init) : inProcess(input, init);
  };
}

/** What answers the requests of a person's browser: the cloud below `/sync/`, and Todo's server for the rest. */
export function serverFor(name: Name, page: () => string = () => "", isSignedIn = () => true) {
  const id = idOf(name);
  const app = createApp({ signedIn: async () => (isSignedIn() ? { id, caller: cloud.caller(id) } : null), page });
  return async (request: Request): Promise<Response> => {
    const headers = new Headers(request.headers);
    headers.delete("cookie");
    if (isSignedIn()) headers.set("cookie", `${SESSION_COOKIE}=try; ${cloud.cookieOf(id)}`);
    const { method } = request;
    const body = method === "GET" || method === "HEAD" ? undefined : await request.arrayBuffer();
    const url = new URL(request.url);
    const mount = `/apps/${manifest.id}`;
    if (url.pathname.startsWith(`${mount}/sync/`)) return cloud.fromBrowser(new Request(url, { method, headers, body }));
    url.pathname = url.pathname.slice(mount.length) || "/";
    return app.fetch(new Request(url, { method, headers, body }));
  };
}

/** What the page of a person does in a browser that keeps no copy, so each call reaches the cloud at once. */
export function apiOf(name: Name, as: Name = name): Api {
  const server = serverFor(name);
  const ask = (path: string, init: RequestInit = {}) =>
    server(
      new Request(`http://localhost/apps/${manifest.id}/api/${path}`, {
        ...init,
        headers: { origin: "http://localhost", host: "localhost", "x-todo-person": idOf(as), ...Object.fromEntries(new Headers(init.headers)) },
      }),
    );
  return apiFor({
    me: idOf(name),
    copy: {
      // A page without a copy has no list of refused changes, and its client asks nobody.
      fetch: (path, init) =>
        path.endsWith("/refused") ? Promise.resolve(Response.json({ refused: [] })) : ask(`local-data/${path.replace(/^\/+/, "")}`, init),
    },
    async send<T>(method: string, path: string, body?: unknown) {
      const res = await ask(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const answer = (await res.json()) as { error?: string };
      if (!res.ok) throw new Refusal(res.status, String(answer.error));
      return answer as T;
    },
    waiting: () => 0,
    sync: async () => "complete",
  });
}

/** A picture of one point. */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
