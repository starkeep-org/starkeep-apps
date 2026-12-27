/** The people of the try, and Todo's server for each of them on a stand-in for the cloud. */
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Hono } from "hono";
import manifest from "../starkeep.manifest.json" with { type: "json" };
import { createApp } from "../src/server/app";

/** The checkout that `tsconfig.json` takes `@starkeep/app-client` from. */
const core = fileURLToPath(new URL("../../../starkeep-core-sta-463/", import.meta.url));
const { createFakeSharedData } = await import(
  pathToFileURL(resolve(core, "packages/testkit/src/index.ts")).href
);

export const PEOPLE = [
  { name: "Sam", id: "11111111-1111-4111-8111-111111111111" },
  { name: "Kim", id: "22222222-2222-4222-8222-222222222222" },
  { name: "Alex", id: "33333333-3333-4333-8333-333333333333" },
  { name: "Robin", id: "44444444-4444-4444-8444-444444444444" },
] as const;

export type Name = (typeof PEOPLE)[number]["name"];
export const idOf = (name: Name): string => PEOPLE.find((person) => person.name === name)!.id;

/** Replaces `fetch`, so the servers reach the stand-in and nothing else. */
export function startPeople(page: () => string): (name: Name) => Hono {
  const cloud = createFakeSharedData({
    appId: manifest.id,
    tables: manifest.infraRequirements.appSharedData.tables,
    people: PEOPLE.map((person) => ({ ...person, mayUseApp: true, admin: false })),
  });
  globalThis.fetch = cloud.fetch;
  return (name) => {
    const id = idOf(name);
    const caller = { userToken: cloud.tokenOf(id) as string, creds: cloud.creds };
    return createApp({ signedIn: async () => ({ id, caller }), page });
  };
}

/** A request to a person's server, as the page sends it. */
export async function ask(app: Hono, method: string, path: string, body?: unknown) {
  const res = await app.request(`http://localhost/api/${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
}
