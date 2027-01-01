import { randomUUID } from "node:crypto";
import { newGroupId } from "@starkeep/app-client";
import { ask, attach, idOf, type Name, type Server } from "./people";

/** Kim's team with one project, which Sam can write and Alex can read. */
export async function addSamples(appOf: (name: Name) => Server): Promise<void> {
  const send = async (name: Name, method: string, path: string, body: unknown): Promise<any> => {
    const { status, body: answer } = await ask(appOf(name), method, path, body);
    if (status !== 200) throw new Error(`${method} ${path}: ${status} ${JSON.stringify(answer)}`);
    return answer;
  };
  const team = newGroupId();
  await send("Kim", "POST", "teams", { id: team, name: "Family" });
  await send("Kim", "PUT", `teams/${team}/members/${idOf("Sam")}`, { canWrite: true });
  await send("Kim", "PUT", `teams/${team}/members/${idOf("Alex")}`, { canWrite: false });
  const trip = randomUUID();
  await send("Kim", "POST", `teams/${team}/projects`, { id: trip, name: "Trip to Boston" });
  const task = async (fields: Record<string, unknown>, comments: [Name, string][] = []) => {
    const id = randomUUID();
    await send("Kim", "POST", `teams/${team}/tasks`, { id, project_id: trip, ...fields });
    for (const [name, text] of comments) {
      await send(name, "POST", `teams/${team}/tasks/${id}/comments`, { id: randomUUID(), text });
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
  const attached = await attach(appOf("Kim"), team, pack, "packing-list.md", "text/markdown", Buffer.from(list));
  if (attached.status !== 200) throw new Error(`The sample file answered ${attached.status}`);
  await task({ title: "Pack rain jackets", parent_id: pack, status: "done" });
  await task({ title: "Pack the camera", parent_id: pack });
  await task({ title: "Buy museum tickets", status: "blocked" });
  await task({ title: "Look for a boat tour", status: "backlog" });
  await send("Kim", "PUT", `teams/${team}/tasks/${train}/relations/${team}/${hotel}`, {});
  await task({ title: "Ask the neighbors to water the plants", project_id: null, status: "done", assignee: idOf("Kim") });
}
