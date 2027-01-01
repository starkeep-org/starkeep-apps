/**
 * The local try: two windows, each for one of four people, with a switch for the connection.
 * Nothing reaches a real cloud or a Starkeep installation, and the cloud's entries disappear
 * when the command ends. A browser keeps its copy, and the next try takes the place of it.
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { PEOPLE } from "./people";
import { addSamples } from "./samples";
import { startServers } from "./servers";

const PORT = Number(process.env["TODO_TRY_PORT"] ?? 4690);
const servers = await startServers(PORT, addSamples);
const windows = PEOPLE.map(({ name }, i) => ({ name, url: servers.urlOf(i) }));
const page = readFileSync(new URL("./page.html", import.meta.url), "utf8").replace("/*PEOPLE*/[]", JSON.stringify(windows));
createServer((req, res) => {
  const [, person, state] = /^\/person\/(\d)\/(online|offline)$/.exec(req.url ?? "") ?? [];
  if (req.method === "POST" && person) {
    servers.setConnection(Number(person), state === "online");
    return void res.writeHead(204).end();
  }
  const offline = PEOPLE.flatMap((_, i) => (servers.isConnected(i) ? [] : [i]));
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(page.replace("/*OFFLINE*/[]", JSON.stringify(offline)));
}).listen(PORT, "127.0.0.1", () => console.log(`Todo: http://127.0.0.1:${PORT}\nCtrl-C stops the try.`));
