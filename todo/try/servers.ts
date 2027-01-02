/** Todo for four people, each at a port of this computer, over the cloud of this process. */
import { createServer, type Server as HttpServer } from "node:http";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { localFetch } from "@starkeep/app-client/local";
import { buildPage } from "../build-page";
import manifest from "../starkeep.manifest.json" with { type: "json" };
import { PEOPLE, serverFor, startCloud, STORAGE } from "./people";

const BASE = `/apps/${manifest.id}`;
const [{ publicPaths, staticAssetPaths }] = manifest.infraRequirements.compute.handlers as unknown as [Record<"publicPaths" | "staticAssetPaths", string[]>];
const isOneOf = (paths: string[], path: string) => paths.some((each) => (each.endsWith("*") ? path.startsWith(each.slice(0, -1)) : path === each));

/** The outer page says when the connection is back, as a browser does for a real one. */
const HEARS_ONLINE = `<script>addEventListener("message", (e) => e.data === "online" && dispatchEvent(new Event("online")))</script>`;
const SIGN_IN = `<!doctype html><meta name="viewport" content="width=device-width"><title>Sign in</title><form method="post"><button>Sign in</button></form>`;

export interface Servers {
  urlOf(person: number): string;
  /** Without a connection, the person's browser gets no answer. */
  setConnection(person: number, connected: boolean): void;
  isConnected(person: number): boolean;
  /** Ends the person's session, as its time does. */
  endSession(person: number): void;
  /** An outage of the sign-in service: nobody can renew the person's ended token or check the session. */
  setSignInService(person: number, answers: boolean): void;
  /** The cloud answers that it is too busy, before Todo's server runs. */
  setBusy(person: number, busy: boolean): void;
  /** How long each request that is no GET waits for the cloud. */
  setDelay(person: number, ms: number): void;
  /** Whether the cloud's answers to changes arrive. The cloud keeps the change in both cases. */
  setAnswers(person: number, arrive: boolean): void;
  /** Whether the links of the files arrive. */
  setFileLinks(person: number, arrive: boolean): void;
  /** Another person signs in to Todo in the person's browser. */
  signInAs(person: number, other: number): void;
  /** Each request of a person's page and its copy since the last look, without files of the page itself. */
  takeRequests(person: number): string[];
  close(): void;
}

/** The people get the ports after `port`. */
export async function startServers(port: number, samples: () => Promise<void>): Promise<Servers> {
  // A folder for each port, so a second try leaves the files of the first one alone.
  const dist = new URL(`../dist/${port}/`, import.meta.url);
  await buildPage(fileURLToPath(dist), `${BASE}/`, (built) => built.replace("<head>", `<head>${HEARS_ONLINE}`));
  const html = readFileSync(new URL("index.html", dist), "utf8");
  await startCloud();
  await samples();

  const offline = new Set<number>();
  const signedOut = new Set<number>();
  const unknown = new Set<number>();
  const busy = new Set<number>();
  const withoutLinks = new Set<number>();
  const withoutAnswers = new Set<number>();
  const delays = new Map<number, number>();
  const signedIn = PEOPLE.map((_, index) => index);
  const requests = PEOPLE.map((): string[] => []);

  const start = (index: number): HttpServer => {
    const answers = PEOPLE.map(({ name }) => serverFor(name, () => html, () => !signedOut.has(index)));
    const server = (request: Request) => answers[signedIn[index]!]!(request);
    const files = localFetch({
      app: { fetch: () => new Response(null, { status: 404 }) },
      static: { assetsDir: dist, staticPaths: staticAssetPaths, immutablePaths: ["/_immutable/*"] },
    });

    async function answer(request: Request): Promise<Response> {
      const url = new URL(request.url);
      // The platform's page that ends a sign-out leads back to Todo's address, and not to its sign-in.
      if (!url.pathname.startsWith(`${BASE}/`)) return new Response(null, { status: 302, headers: { location: `${BASE}/` } });
      const path = url.pathname.slice(BASE.length);
      if (isOneOf(staticAssetPaths, path)) {
        url.pathname = path;
        return files(new Request(url));
      }
      if (path.startsWith("/storage/")) {
        const { method } = request;
        const init = method === "PUT" ? { method, body: await request.arrayBuffer() } : {};
        return fetch(`${STORAGE}${path.slice("/storage".length)}${url.search}`, init);
      }
      if (path === "/sign-in") {
        if (request.method !== "POST") return new Response(SIGN_IN, { headers: { "content-type": "text/html" } });
        signedOut.delete(index);
        return new Response(null, { status: 303, headers: { location: `${BASE}/` } });
      }
      // CloudFront answers this one itself, so it runs no function.
      if (path === "/_starkeep/address") return new Response(null, { status: 404 });
      requests[index]!.push(`${request.method} ${path}`);
      if (busy.has(index) && path.startsWith("/api/")) return Response.json({ message: "Service Unavailable" }, { status: 503 });
      if (withoutLinks.has(index) && path.endsWith("/files")) return Response.json({ error: "No links" }, { status: 500 });
      // Without a token, the edge and the gateway answer before Todo's server. The browser's copy signs its syncs itself.
      if ((signedOut.has(index) || unknown.has(index)) && !isOneOf(publicPaths, path) && !path.startsWith("/sync/")) {
        if (request.headers.get("sec-fetch-dest") === "document") return new Response(null, { status: 302, headers: { location: `${BASE}/sign-in` } });
        return Response.json({ message: "Unauthorized" }, { status: 401 });
      }
      if (unknown.has(index) && path.startsWith("/api/session/") && path !== "/api/session/sign-out") {
        return Response.json({ error: "The sign-in service did not answer. Try again.", code: "SESSION_UNKNOWN" }, { status: 503 });
      }
      const res = await server(request);
      if (path === "/api/session/sign-out" && res.ok) signedOut.add(index);
      const text = res.headers.get("content-type")?.includes("json") ? (await res.text()).replaceAll(STORAGE, `${url.origin}${BASE}/storage`) : null;
      return text === null ? res : new Response(text, { status: res.status, headers: res.headers });
    }

    return createServer(async (req, res) => {
      if (offline.has(index)) return void req.socket.destroy();
      const { method = "GET" } = req;
      const headers = new Headers(Object.entries(req.headers).map(([name, value]) => [name, String(value)] as [string, string]));
      const isRead = method === "GET" || method === "HEAD";
      const body = isRead ? undefined : await new Response(Readable.toWeb(req) as ReadableStream).arrayBuffer();
      if (!isRead) await new Promise((done) => setTimeout(done, delays.get(index) ?? 0));
      const answered = await answer(new Request(`http://${req.headers.host}${req.url}`, { method, headers, body })).catch((err: unknown) => {
        console.error(err);
        return Response.json({ error: "The try failed" }, { status: 500 });
      });
      // A connection that ended while the cloud worked loses its answer, as a real one does.
      if (offline.has(index) || (withoutAnswers.has(index) && !isRead)) return void req.socket.destroy();
      res.writeHead(answered.status, Object.fromEntries(answered.headers));
      res.end(Buffer.from(await answered.arrayBuffer()));
    });
  };

  const servers = PEOPLE.map((_, index) => start(index).listen(port + 1 + index, "127.0.0.1"));
  return {
    urlOf: (index) => `http://127.0.0.1:${port + 1 + index}${BASE}/`,
    setConnection(index, connected) {
      if (connected) return void offline.delete(index);
      offline.add(index);
      servers[index]!.closeAllConnections();
    },
    isConnected: (index) => !offline.has(index),
    endSession: (index) => void signedOut.add(index),
    setSignInService: (index, answers) => void (answers ? unknown.delete(index) : unknown.add(index)),
    setBusy: (index, isBusy) => void (isBusy ? busy.add(index) : busy.delete(index)),
    setDelay: (index, ms) => void delays.set(index, ms),
    setAnswers: (index, arrive) => void (arrive ? withoutAnswers.delete(index) : withoutAnswers.add(index)),
    setFileLinks: (index, arrive) => void (arrive ? withoutLinks.delete(index) : withoutLinks.add(index)),
    signInAs: (index, other) => void (signedIn[index] = other),
    takeRequests: (index) => requests[index]!.splice(0),
    close: () => servers.forEach((server) => void server.close().closeAllConnections()),
  };
}
