/** The people of the try, and Todo's server for each of them on a stand-in for the cloud. */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { SharedDataCaller } from "@starkeep/app-client";
import { SESSION_COOKIE } from "@starkeep/app-client/auth";
import manifest from "../starkeep.manifest.json" with { type: "json" };
import { createApp } from "../src/server/app";
import { createFakeGroups } from "./groups";

// Outside a cloud, the client takes the answer for a project that is not there as "needs the cloud".
process.env["STARKEEP_APP_CLIENT_MODE"] = "cloud";

/** The checkout that `tsconfig.json` takes `@starkeep/app-client` from. */
const core = fileURLToPath(new URL("../../../starkeep-core-sta-625-files/", import.meta.url));

export const PEOPLE = [
  { name: "Sam", id: "11111111-1111-4111-8111-111111111111" },
  { name: "Kim", id: "22222222-2222-4222-8222-222222222222" },
  { name: "Alex", id: "33333333-3333-4333-8333-333333333333" },
  { name: "Robin", id: "44444444-4444-4444-8444-444444444444" },
] as const;

export type Name = (typeof PEOPLE)[number]["name"];
export const idOf = (name: Name): string => PEOPLE.find((person) => person.name === name)!.id;

/** Todo's server for one person. */
export interface Server {
  fetch(request: Request): Promise<Response>;
}

/** The server for a person who counts as signed in. In a cloud, the server sends a page without a session away. */
export function serverFor(person: string, caller: SharedDataCaller, page: () => string = () => ""): Server {
  const app = createApp({ signedIn: async () => ({ id: person, caller }), page });
  return {
    async fetch(request) {
      const headers = new Headers(request.headers);
      headers.set("cookie", `${SESSION_COOKIE}=try`);
      const { method, url } = request;
      const body = method === "GET" ? undefined : await request.text();
      return app.fetch(new Request(url, { method, headers, body }));
    },
  };
}

/** What a person's server signs its requests with. */
export let callerOf: (name: Name) => SharedDataCaller;

/** Serves the files at a port of this computer, for a page in a browser. */
export let serveFiles: () => Promise<void>;

/** Replaces `fetch`, so the servers reach the stand-in and nothing else. */
export async function startPeople(page: () => string): Promise<(name: Name) => Server> {
  const testkit = await import(pathToFileURL(resolve(core, "packages/testkit/src/index.ts")).href);
  const cloud = createFakeGroups(testkit.createFakeSharedData, {
    appId: manifest.id,
    tables: manifest.infraRequirements.appSharedData.tables,
    files: true,
    people: PEOPLE.map((person) => ({ ...person, mayUseApp: true, admin: false })),
  });
  globalThis.fetch = cloud.fetch;
  serveFiles = () => cloud.serveFiles();
  callerOf = (name) => ({ userToken: cloud.tokenOf(idOf(name)), creds: cloud.creds });
  return (name) => serverFor(idOf(name), callerOf(name), page);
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
