import { randomUUID } from "node:crypto";
import { newGroupId } from "@starkeep/app-client";
import type { TaskChange } from "../src/shared";
import { apiOf, idOf, type Name } from "./people";

/** Kim's team with one project, which Sam can write and Alex can read. */
export async function addSamples(): Promise<void> {
  const kim = apiOf("Kim");
  const team = newGroupId();
  await kim.addTeam({ id: team, name: "Family" });
  await kim.setMember(team, idOf("Sam"), true);
  await kim.setMember(team, idOf("Alex"), false);
  const trip = randomUUID();
  await kim.addProject({ id: trip, team_id: team, name: "Trip to Boston" });
  const task = async ({ notes, ...fields }: TaskChange & { title: string }, comments: [Name, string][] = []) => {
    const one = { id: randomUUID(), team_id: team };
    await kim.addTask(team, { id: one.id, project_id: trip, ...fields });
    if (notes) await kim.changeTask(one, { notes });
    for (const [name, text] of comments) await apiOf(name).addComment(one, { id: randomUUID(), text });
    return one;
  };
  const train = await task({ title: "Book the train", status: "doing", assignee: idOf("Sam") }, [
    ["Sam", "The 9:40 train has a quiet car."],
    ["Kim", "Good, take that one."],
  ]);
  const hotel = await task({ title: "Reserve a hotel", status: "review", notes: "Three rooms, close to the harbor.", assignee: idOf("Alex") });
  const pack = await task({ title: "Pack the bags" });
  const list = "# Packing list\n\n- [x] Passports\n- [ ] Chargers\n- [ ] Umbrella\n";
  await kim.addAttachment(pack, new File([list], "packing-list.md", { type: "text/markdown" }));
  await task({ title: "Pack rain jackets", parent_id: pack.id, status: "done" });
  await task({ title: "Pack the camera", parent_id: pack.id });
  await task({ title: "Buy museum tickets", status: "blocked" });
  await task({ title: "Look for a boat tour", status: "backlog" });
  await kim.relate(train, hotel);
  await task({ title: "Ask the neighbors to water the plants", project_id: null, status: "done", assignee: idOf("Kim") });
}
