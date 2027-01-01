/**
 * The cloud of the local try: the broker's own handler of Starkeep over a database in this
 * process, from the tests of the checkout that `tsconfig.json` names. Each person holds
 * this one app. Nothing here reaches a network.
 */
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { SharedDataCaller } from "@starkeep/app-client";
import manifest from "../starkeep.manifest.json" with { type: "json" };

const tests = fileURLToPath(
  new URL("../../../starkeep-core-todo-offline/packages/admin-installer/builtin-apps/cloud-data-server/__tests__/", import.meta.url),
);
/** The checkout types these files. This project does not. */
const load = (path: string): Promise<any> => import(pathToFileURL(resolve(tests, path)).href);

// The stored times carry no zone, and a real cloud runs in this one.
process.env["TZ"] = "UTC";

const HOST = "https://cloud.execute-api.test";
const WEEK_S = 7 * 24 * 3600;

export interface Cloud {
  /** What a person's server signs its requests with. */
  caller(person: string): SharedDataCaller;
  /** The cookie of a signed-in person. */
  cookieOf(person: string): string;
  /** Takes the app away from a person's account. */
  takeAppFrom(person: string): Promise<void>;
  /** A request of a browser to an address that the cloud answers itself, as CloudFront hands it on. */
  fromBrowser(request: Request): Promise<Response>;
  /** What a link of the storage answers. Starkeep's own tests check who gets a link. */
  follow(link: URL, init?: RequestInit): Promise<Response>;
}

export async function openCloud(people: readonly { id: string; name: string }[]): Promise<Cloud> {
  const appId = manifest.id;
  const [{ openLocalCloud }, { currentPlatformState }, tokens, browsers, { __setPlatformStateReaderForTests }] = await Promise.all(
    ["local-cloud.ts", "platform-state-fixtures.ts", "user-token.ts", "browser-key-fixture.ts", "../src/platform-state.ts"].map(load),
  );
  const tables = manifest.infraRequirements.appSharedData.tables.map((table) => ({ indexes: [], ...table }));
  const cloud = await openLocalCloud(
    { [appId]: { shared: tables, files: { groups: true } } },
    Object.fromEntries(people.map(({ id, name }) => [id, { name, apps: [appId] }])),
  );
  Object.assign(process.env, {
    STARKEEP_CLOUD_DATA_BASE: HOST,
    STARKEEP_USER_POOL_ID: tokens.TEST_POOL_ID,
    STARKEEP_USER_POOL_CLIENT_ID: tokens.TEST_CLIENT_ID,
  });
  // The tests hand their servers the secret. Todo's data proxy reads it from AWS, with the name of the app in it.
  const require = createRequire(resolve(tests, "local-cloud.ts"));
  const { GetParameterCommand, SSMClient } = require("@aws-sdk/client-ssm");
  require("aws-sdk-client-mock").mockClient(SSMClient).on(GetParameterCommand).resolves({
    Parameter: { Value: JSON.stringify({ appId, hmacSecret: cloud.caller(people[0]!.id, appId).creds.hmacSecret }) },
  });
  __setPlatformStateReaderForTests(async () => currentPlatformState());
  await cloud.reset();
  await cloud.database.query(
    `INSERT INTO platform.app_registry (app_id, version, name, web_app, manifest) VALUES ($1, $2, $3, true, $4)`,
    [appId, manifest.version, manifest.name, JSON.stringify(manifest)],
  );
  const tokenOf = new Map<string, string>();
  for (const { id, name } of people) {
    const exp = Math.floor(Date.now() / 1000) + WEEK_S;
    tokenOf.set(id, await tokens.mintTestUserToken({ sub: id, email: `${name.toLowerCase()}@example.com`, exp, "cognito:groups": [] }));
  }
  const { creds } = cloud.caller(people[0]!.id, appId);
  return {
    caller: (person) => ({ userToken: tokenOf.get(person)!, creds }),
    cookieOf: (person) => `sk_token=${tokenOf.get(person)}`,
    takeAppFrom: (person) => cloud.allow(person, []),
    async fromBrowser(request) {
      const url = new URL(request.url);
      const headers = new Headers(request.headers);
      headers.set("x-starkeep-origin", browsers.ORIGIN_SECRET);
      const body = await request.text();
      return fetch(`${HOST}${url.pathname}${url.search}`, { method: request.method, headers, body });
    },
    async follow({ pathname, searchParams }, { method, body } = {}) {
      const [key, files] = [decodeURIComponent(pathname.slice(1)), cloud.s3.bucket as Map<string, Uint8Array<ArrayBuffer>>];
      if (method === "PUT") {
        files.set(key, new Uint8Array(await new Response(body).arrayBuffer()));
        return new Response(null, { status: 200 });
      }
      const headers = { "content-type": searchParams.get("response-content-type") ?? "" };
      return files.has(key) ? new Response(files.get(key), { headers }) : new Response(null, { status: 404 });
    },
  };
}
