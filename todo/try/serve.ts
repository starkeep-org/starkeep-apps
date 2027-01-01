/**
 * The local try: the app for four people, each on a port, over the cloud's own code
 * in this process. Nothing reaches a real cloud or a Starkeep installation, and the
 * cloud's entries disappear when the command ends. A browser keeps its copy, and the
 * first answer of the next try takes the place of it.
 */
import { createServer, type Server as HttpServer } from "node:http";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { localFetch } from "@starkeep/app-client/local";
import { buildPage } from "../build-page";
import { fill } from "./fill";
import { cloud, PEOPLE, startPeople, type Server } from "./people";
import { addSamples } from "./samples";

const TRY_PORT = Number(process.env["TODO_TRY_PORT"] ?? 4680);
const BASE = "/apps/todo";
// A folder for each port, so a second try leaves the files of the first one alone.
const dist = new URL(`../dist/${TRY_PORT}/`, import.meta.url);

/** The outer page says when the connection is back, as a browser does for a real one. */
const HEARS_ONLINE = `<script>addEventListener("message", (e) => e.data === "online" && dispatchEvent(new Event("online")))</script>`;

await buildPage(fileURLToPath(dist), `${BASE}/`, (built) => built.replace("<head>", `<head>${HEARS_ONLINE}`));
const html = readFileSync(new URL("index.html", dist), "utf8");
const appOf = await startPeople(() => html);
if (process.env["TODO_TRY_MANY"]) await fill(appOf("Sam"));
else await addSamples(appOf);

/** How long each request to Todo or the cloud takes longer, such as 200 for a real cloud. */
const DELAY_MS = Number(process.env["TODO_TRY_DELAY_MS"] ?? 0);

/** The people whose server answers nothing. */
const offline = new Set<number>();

const startOf = (index: number, app: Server): HttpServer => {
  const answer = localFetch({
    app: {
      fetch: (request) => {
        const url = new URL(request.url);
        // The cloud knows its own address with the app in it, and the app's server the rest.
        if (!url.pathname.startsWith(`${BASE}/sync/`)) url.pathname = url.pathname.slice(BASE.length) || "/";
        return app.fetch(new Request(url, request));
      },
    },
  });
  const files = localFetch({
    app: { fetch: () => new Response(null, { status: 404 }) },
    static: { assetsDir: dist, staticPaths: ["/_immutable/*", "/shell-worker.js"], immutablePaths: ["/_immutable/*"] },
  });
  return createServer(async (req, res) => {
    if (offline.has(index)) return void req.socket.destroy();
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    if (!url.pathname.startsWith(`${BASE}/`)) return void res.writeHead(302, { location: `${BASE}/` }).end();
    const { method = "GET" } = req;
    const headers = new Headers(Object.entries(req.headers).map(([name, value]) => [name, String(value)] as [string, string]));
    const body = method === "GET" || method === "HEAD" ? undefined : await new Response(Readable.toWeb(req) as ReadableStream).text();
    const below = url.pathname.slice(BASE.length);
    const isFile = method === "GET" && (below.startsWith("/_immutable/") || below === "/shell-worker.js");
    const asked = new URL(isFile ? below : url.pathname, url);
    asked.search = url.search;
    if (!isFile) await new Promise((done) => setTimeout(done, DELAY_MS));
    const before = cloud.statements.length;
    const answered = await (isFile ? files : answer)(new Request(asked, { method, headers, body })).catch((err: unknown) => {
      console.error(err);
      return Response.json({ error: "The try failed" }, { status: 500 });
    });
    if (process.env["TODO_TRY_LOG"] && !isFile) {
      console.log(`${method} ${below} ${cloud.statements.length - before} statements, ${body?.length ?? 0} letters in`);
    }
    // A connection that ended while the cloud worked loses its answer, as a real one does.
    if (offline.has(index)) return void req.socket.destroy();
    res.writeHead(answered.status, Object.fromEntries(answered.headers));
    res.end(Buffer.from(await answered.arrayBuffer()));
  });
};

const servers = PEOPLE.map(({ name }, i) => startOf(i, appOf(name)).listen(TRY_PORT + 1 + i, "127.0.0.1"));
const windows = PEOPLE.map(({ name }, i) => ({ name, url: `http://127.0.0.1:${TRY_PORT + 1 + i}${BASE}/` }));
const page = readFileSync(new URL("./page.html", import.meta.url), "utf8").replace("/*PEOPLE*/[]", JSON.stringify(windows));
createServer((req, res) => {
  const [, person, state] = /^\/person\/(\d)\/(online|offline)$/.exec(req.url ?? "") ?? [];
  if (req.method === "POST" && person) {
    if (state === "offline") {
      offline.add(Number(person));
      servers[Number(person)]!.closeAllConnections();
    } else offline.delete(Number(person));
    return void res.writeHead(204).end();
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(page.replace("/*OFFLINE*/[]", JSON.stringify([...offline])));
}).listen(TRY_PORT, "127.0.0.1", () => console.log(`Todo: http://127.0.0.1:${TRY_PORT}\nCtrl-C stops the try.`));
