/** Measures a load with many tasks: the size of the answer, and the requests to the cloud. No server and no cloud take part. */
import { randomUUID } from "node:crypto";
import { storeFor } from "../src/server/store";
import { ask, callerOf, startPeople } from "./people";

const [TASKS, NOTES, COMMENTS, TEXT] = [1_000, 2_000, 2_000, 400];

const appOf = startPeople(() => "");
const cloud = globalThis.fetch;
let [requests, bytes] = [0, 0];
globalThis.fetch = async (input, init) => {
  const res = await cloud(input, init);
  requests += 1;
  bytes += (await res.clone().arrayBuffer()).byteLength;
  return res;
};
const load = async (path = "all") => {
  [requests, bytes] = [0, 0];
  const from = performance.now();
  const answer = await ask(appOf("Sam"), "GET", path);
  if (answer.status !== 200) throw new Error(`the load answered ${answer.status}`);
  const size = Buffer.byteLength(JSON.stringify(answer.body));
  return `${Math.round(size / 1000)} KB to the page, ${requests} requests to the cloud with ${Math.round(bytes / 1000)} KB, ${Math.round(performance.now() - from)} ms here`;
};

await load();
const store = storeFor(callerOf("Sam"));
const project = randomUUID();
await ask(appOf("Sam"), "POST", "projects", { id: project, name: "Starkeep" });
const words = "sync cloud album photo member device change picture link install ".repeat(200);
const tasks = Array.from({ length: TASKS }, () => randomUUID());
for (const [i, id] of tasks.entries()) {
  const status = i % 3 === 0 ? "todo" : "done";
  const notes = words.slice(i % 50, (i % 50) + NOTES);
  const created_at = new Date(1.76e12 + i * 6e4).toISOString();
  await store.add("tasks", { id, project_id: project, title: `Task ${i} about a sync of photos`, notes: null, status, created_at });
  await store.add("texts", { id, project_id: project, task_id: id, text: notes });
  await store.add("numbers", { project_id: project, number: i + 1, task_id: id });
}
for (let i = 0; i < COMMENTS; i += 1) {
  const created_at = new Date(1.761e12 + i * 6e4).toISOString();
  const place = { id: randomUUID(), project_id: project, task_id: tasks[i % TASKS]! };
  await store.add("texts", { ...place, text: words.slice(0, TEXT) });
  await store.add("comments", { ...place, text: "", created_at });
}
console.log(`${TASKS} tasks with ${NOTES} letters of notes, ${COMMENTS} comments with ${TEXT} letters`);
console.log("a load:", await load());
console.log("a search:", await load("find?q=sync"));
console.log("an open task:", await load(`tasks/${tasks[0]}/texts`));
process.exit(0);
