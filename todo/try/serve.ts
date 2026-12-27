/**
 * The local try: the app for four people, each on a port, over a stand-in for
 * the cloud. Nothing reaches a real cloud or a Starkeep installation, and the
 * entries disappear when the command ends.
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { serveLocal } from "@starkeep/app-client/local";
import { build } from "vite";
import { startFiles } from "./files";
import { PEOPLE, startPeople } from "./people";
import { addSamples } from "./samples";

const TRY_PORT = Number(process.env["TODO_TRY_PORT"] ?? 4580);
const root = fileURLToPath(new URL("..", import.meta.url));
// A folder for each port, so a second try leaves the files of the first one alone.
const dist = new URL(`../dist/${TRY_PORT}/`, import.meta.url);

process.env["VITE_LOAD_EVERY_MS"] = "1000";
await build({
  configFile: false,
  logLevel: "warn",
  root,
  plugins: [react()],
  build: { outDir: fileURLToPath(dist), assetsDir: "_immutable", target: "es2022", emptyOutDir: true },
});

const html = readFileSync(new URL("index.html", dist), "utf8");
const files = await startFiles(TRY_PORT + 9);
const appOf = startPeople(() => html, files);
await addSamples(appOf);

const windows = PEOPLE.map(({ name }, i) => ({ name, url: `http://127.0.0.1:${TRY_PORT + 1 + i}/` }));
PEOPLE.forEach(({ name }, i) =>
  serveLocal({
    app: appOf(name),
    port: TRY_PORT + 1 + i,
    static: { assetsDir: dist, staticPaths: ["/_immutable/*"], immutablePaths: ["/_immutable/*"] },
    onListen: () => {},
  }),
);

const page = readFileSync(new URL("./page.html", import.meta.url), "utf8").replace(
  "/*PEOPLE*/[]",
  JSON.stringify(windows),
);
createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(page);
}).listen(TRY_PORT, "127.0.0.1", () =>
  console.log(`Todo: http://127.0.0.1:${TRY_PORT}\nCtrl-C stops the try.`),
);
