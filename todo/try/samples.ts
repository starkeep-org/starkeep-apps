import { randomUUID } from "node:crypto";
import type { Hono } from "hono";
import { ask, idOf, realFetch, type Name } from "./people";

const LIST = `# Packing list

| Who | What |
| --- | --- |
| Sam | Tickets |
| Kim | Chargers |

- [x] Rain jackets
- [ ] Walking shoes
- [ ] A book for the train
`;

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
  await task({ title: "Book the train", status: "doing", assignee: idOf("Sam") }, [
    ["Sam", "The 9:40 train has a quiet car."],
    ["Kim", "Good, take that one."],
  ]);
  await task({ title: "Reserve a hotel", notes: "Three rooms, close to the harbor.", assignee: idOf("Alex") });
  const packing = await task({ title: "Pack rain jackets" });
  const [id, type] = [randomUUID(), "text/markdown"];
  const { url } = await send("Kim", "POST", `tasks/${packing}/uploads`, { id, type, size: Buffer.byteLength(LIST) });
  await realFetch(url, { method: "PUT", headers: { "content-type": type }, body: LIST });
  await send("Kim", "POST", `tasks/${packing}/attachments`, { id, name: "packing-list.md" });
  await task({ title: "Ask the neighbors to water the plants", status: "done", assignee: idOf("Kim") });
}
