/**
 * The local try: the app's real build on two simulated devices, which sync
 * through the testkit's stand-in cloud. Nothing reaches a real cloud or a
 * Starkeep installation.
 *
 * `STARKEEP_CORE_DIR` names a built starkeep-core checkout. The try takes the
 * offline client from there too, because the merge of single fields (STA-22)
 * is on core's main branch and not yet in a release.
 */
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import manifest from "../starkeep.manifest.json" with { type: "json" };

const root = fileURLToPath(new URL("..", import.meta.url));
const core = resolve(process.env["STARKEEP_CORE_DIR"] ?? resolve(root, "../../starkeep-core"));
const fromCore = (path: string) => import(pathToFileURL(resolve(core, path)).href);

const TRY_PORT = Number(process.env["TODO_TRY_PORT"] ?? 4570);
const DEVICES = [
  { name: "Laptop", port: TRY_PORT + 1 },
  { name: "Phone", port: TRY_PORT + 2 },
];
const BASE_PATH = "/apps/todo";
const STATIC_PATHS = ["/_immutable/*", "/shell-worker.js"];
const SHELL_PATHS = ["/"];
const NOTICES = { key: "todo-try", prefix: "sktest" };

const { startFakeCloud, FAKE_CLOUD_USER_ID } = await fromCore("packages/testkit/src/fake-cloud.ts");
const { startFakeNoticeBroker } = await fromCore("packages/testkit/src/fake-notice-broker.ts");
const { writeShellWorker, stripBasePath } = await fromCore("packages/app-client/dist/web.js");
const { createStaticResponder } = await fromCore("packages/app-client/src/static.ts");

process.env["VITE_TRY"] = "1";
const client = resolve(core, "packages/app-client/dist/browser");
const assetsDir = resolve(root, "dist");
await build({
  configFile: false,
  logLevel: "warn",
  root,
  base: `${BASE_PATH}/`,
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^@starkeep\/app-client\/browser\/worker/, replacement: resolve(client, "worker.js") },
      { find: /^@starkeep\/app-client\/browser$/, replacement: resolve(client, "index.js") },
    ],
  },
  worker: { format: "es" },
  build: { outDir: assetsDir, assetsDir: "_immutable", target: "es2022", emptyOutDir: true },
});
await writeShellWorker({ manifest, assetsDir, staticPaths: STATIC_PATHS, shellPaths: SHELL_PATHS });

const cloud = await startFakeCloud();
cloud.installApp(manifest);
const broker = await startFakeNoticeBroker(NOTICES);
cloud.setPush({ broker, ...NOTICES });

const responder = createStaticResponder({
  assetsDir,
  staticPaths: STATIC_PATHS,
  immutablePaths: ["/_immutable/*"],
  shellPaths: SHELL_PATHS,
  staticMiss: "notFound",
});
const offline = new Set<string>();
let keys = 0;

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function toCloud(req: IncomingMessage, res: ServerResponse): void {
  const upstream = httpRequest(
    { host: "127.0.0.1", port: cloud.port, path: req.url, method: req.method, headers: req.headers },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", () => res.destroy());
  req.pipe(upstream);
}

for (const device of DEVICES) {
  createServer((req, res) => {
    // No network: the connection drops, as a browser sees it offline.
    if (offline.has(device.name)) return void req.socket.destroy();
    const { pathname } = new URL(req.url ?? "/", "http://todo");
    if (pathname === "/") {
      res.writeHead(302, { location: `${BASE_PATH}/` });
      return void res.end();
    }
    if (pathname === `${BASE_PATH}/api/session`) {
      return json(res, 200, { signedIn: true, userId: FAKE_CLOUD_USER_ID, grants: [], labelKeys: [] });
    }
    if (pathname === `${BASE_PATH}/api/session/browser-key`) {
      return json(res, 200, { keyId: `key-${++keys}` });
    }
    if (pathname.startsWith(`${BASE_PATH}/api/`)) return json(res, 503, { error: "Not in the try" });
    const path = stripBasePath(BASE_PATH, pathname);
    if (path === null || (req.method !== "GET" && req.method !== "HEAD")) return toCloud(req, res);
    void responder(new Request(`http://todo${req.url}`, { method: req.method }), path).then(
      async (served: Response | null) => {
        if (!served) return toCloud(req, res);
        res.writeHead(served.status, Object.fromEntries(served.headers));
        res.end(Buffer.from(await served.arrayBuffer()));
      },
    );
  }).listen(device.port, "127.0.0.1");
}

const page = readFileSync(new URL("./page.html", import.meta.url), "utf8").replace(
  "/*DEVICES*/[]",
  JSON.stringify(DEVICES.map((d) => ({ ...d, url: `http://localhost:${d.port}${BASE_PATH}/` }))),
);
createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://todo");
  if (url.pathname === "/network" && req.method === "POST") {
    const device = url.searchParams.get("device") ?? "";
    if (url.searchParams.get("online") === "true") offline.delete(device);
    else offline.add(device);
    return json(res, 200, { offline: [...offline] });
  }
  if (url.pathname !== "/") return json(res, 404, {});
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(page);
}).listen(TRY_PORT, "127.0.0.1", () =>
  console.log(`Todo: http://localhost:${TRY_PORT}\nCtrl-C stops the try.`),
);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void Promise.allSettled([broker.close(), cloud.close()]).then(() => process.exit(0));
    setTimeout(() => process.exit(0), 2_000).unref();
  });
}
