import { randomUUID } from "node:crypto";
import type { Hono } from "hono";
import { ask, attach, idOf, type Name } from "./people";

/** Kim's project, which Sam can write and Alex can read. */
export async function addSamples(appOf: (name: Name) => Hono): Promise<void> {
  const send = async (name: Name, method: string, path: string, body: unknown): Promise<any> => {
    const { status, body: answer } = await ask(appOf(name), method, path, body);
    if (status !== 200) throw new Error(`${method} ${path}: ${status} ${JSON.stringify(answer)}`);
    return answer;
  };
  const project = randomUUID();
  await send("Kim", "POST", "projects", { id: project, name: "Trip to Boston" });
  await send("Kim", "PUT", `projects/${project}/members/${idOf("Sam")}`, { canWrite: true });
  await send("Kim", "PUT", `projects/${project}/members/${idOf("Alex")}`, { canWrite: false });
  const task = async (fields: Record<string, unknown>, comments: [Name, string][] = []) => {
    const id = randomUUID();
    await send("Kim", "POST", `projects/${project}/tasks`, { id, ...fields });
    for (const [name, text] of comments) {
      await send(name, "POST", `tasks/${id}/comments`, { id: randomUUID(), text });
    }
    return id;
  };
  const train = await task({ title: "Book the train", status: "doing", assignee: idOf("Sam") }, [
    ["Sam", "The 9:40 train has a quiet car."],
    ["Kim", "Good, take that one."],
  ]);
  const hotel = await task({ title: "Reserve a hotel", status: "review", notes: "Three rooms, close to the harbor.", assignee: idOf("Alex") });
  const pack = await task({ title: "Pack the bags" });
  const list = "# Packing list\n\n- [x] Passports\n- [ ] Chargers\n- [ ] Umbrella\n";
  const attached = await attach(appOf("Kim"), pack, "packing-list.md", "text/markdown", Buffer.from(list));
  if (attached.status !== 200) throw new Error(`The sample file answered ${attached.status}`);
  await task({ title: "Pack rain jackets", parent_id: pack, status: "done" });
  await task({ title: "Pack the camera", parent_id: pack });
  await task({ title: "Buy museum tickets", status: "blocked" });
  await task({ title: "Look for a boat tour", status: "backlog" });
  await send("Kim", "PUT", `tasks/${train}/relations/${hotel}`, {});
  await task({ title: "Ask the neighbors to water the plants", status: "done", assignee: idOf("Kim") });
}
