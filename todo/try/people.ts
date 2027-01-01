/** The people of the try, and Todo's server for each of them, on the cloud's own code in this process. */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { SharedDataCaller } from "@starkeep/app-client";
import manifest from "../starkeep.manifest.json" with { type: "json" };
import { createApp } from "../src/server/app";

// Outside a cloud, the client takes the answer for a project that is not there as "needs the cloud".
process.env["STARKEEP_APP_CLIENT_MODE"] = "cloud";

/** The checkout that `tsconfig.json` takes `@starkeep/app-client` from. */
const core = fileURLToPath(new URL("../../../starkeep-core-sta-675-thin/", import.meta.url));

export const PEOPLE = [
  { name: "Sam", id: "11111111-1111-4111-8111-111111111111" },
  { name: "Kim", id: "22222222-2222-4222-8222-222222222222" },
  { name: "Alex", id: "33333333-3333-4333-8333-333333333333" },
  { name: "Robin", id: "44444444-4444-4444-8444-444444444444" },
] as const;

export type Name = (typeof PEOPLE)[number]["name"];
export const idOf = (name: Name): string => PEOPLE.find((person) => person.name === name)!.id;

/** Todo's server for one person, with what the cloud answers in front of it. */
export interface Server {
  fetch(request: Request): Promise<Response>;
}

/** What a person's server signs its requests with. */
export let callerOf: (name: Name) => SharedDataCaller;

/** The try's cloud: the handler of Starkeep's cloud over a database in this process. */
export interface Cloud {
  caller(person: string): SharedDataCaller;
  cookieOf(person: string): string;
  fromBrowser(person: string, request: Request): Promise<Response>;
  statements: string[];
}
export let cloud: Cloud;

/** Replaces `fetch`, so the servers reach the cloud of this process and nothing else. */
export async function startPeople(page: () => string): Promise<(name: Name) => Server> {
  const from = (path: string) => import(pathToFileURL(resolve(core, path)).href);
  const { openTryCloud } = await from("packages/admin-installer/builtin-apps/cloud-data-server/__tests__/try-cloud.ts");
  const network = globalThis.fetch;
  cloud = (await openTryCloud(manifest, PEOPLE)) as Cloud;
  const toCloud = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const { hostname } = new URL(input instanceof Request ? input.url : String(input));
    return hostname === "127.0.0.1" || hostname === "localhost" ? network(input, init) : toCloud(input, init);
  };
  callerOf = (name) => cloud.caller(idOf(name));
  const exchange = `/apps/${manifest.id}/sync/`;
  return (name) => {
    const id = idOf(name);
    const app = createApp({ signedIn: async () => ({ id, caller: cloud.caller(id) }), page });
    return {
      async fetch(request) {
        // Groups keep files only on a branch that this one does not have.
        if (request.url.endsWith("/uploads")) return Response.json({ error: "This try keeps no files." }, { status: 501 });
        if (new URL(request.url).pathname.startsWith(exchange)) return cloud.fromBrowser(id, request);
        const headers = new Headers(request.headers);
        headers.set("cookie", `sk_session=try; ${cloud.cookieOf(id)}`);
        const { method, url } = request;
        const body = method === "GET" ? undefined : await request.text();
        return app.fetch(new Request(url, { method, headers, body }));
      },
    };
  };
}

/** A picture of one point. */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/** Uploads a file to a task as the page does, and answers the status of the last request with the file's ID. */
export async function attach(app: Server, project: string, task: string, name: string, type: string, bytes: Buffer) {
  const hash = createHash("sha256").update(bytes).digest("hex");
  const started = await ask(app, "POST", `projects/${project}/tasks/${task}/uploads`, { type, size: bytes.length, hash });
  if (started.status !== 200) return { status: started.status, id: "" };
  const { id, upload } = started.body as { id: string; upload: { url: string; headers: Record<string, string> } };
  const stored = await fetch(upload.url, { method: "PUT", headers: upload.headers, body: new Uint8Array(bytes) });
  if (!stored.ok) return { status: stored.status, id };
  return { status: (await ask(app, "POST", `projects/${project}/tasks/${task}/attachments`, { id, name })).status, id };
}

/** A request to a person's server, as the page sends it. */
export async function ask(app: Server, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await app.fetch(
    new Request(`http://localhost/api/${path}`, {
      method,
      headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  return { status: res.status, body: (await res.json()) as unknown };
}
