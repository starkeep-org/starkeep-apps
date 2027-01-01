import { randomUUID } from "node:crypto";
import { newGroupId } from "@starkeep/app-client";
import { storeFor } from "../src/server/store";
import { ask, callerOf, type Server } from "./people";

const [PROJECTS, TASKS, NOTES, COMMENT] = [5, 100, 600, 200];

/** Gives Sam 5 projects with 100 tasks each, every task with notes and a comment. */
export async function fill(sam: Server): Promise<void> {
  const words = "sync cloud album photo member device change picture link install ".repeat(20);
  for (let p = 1; p <= PROJECTS; p++) {
    const id = newGroupId();
    await ask(sam, "POST", "projects", { id, name: `Project ${p}` });
    const project = storeFor(callerOf("Sam")).in(id);
    for (let i = 0; i < TASKS; i++) {
      const task = randomUUID();
      const created_at = new Date(1.76e12 + i * 6e4).toISOString();
      const notes = `${words.slice(i % 50, (i % 50) + NOTES)} ${i % 25 === 0 ? "needle" : ""}`;
      await project.add("tasks", { id: task, title: `Task ${i} about photos`, status: i % 3 === 0 ? "done" : "todo", created_at });
      await project.add("texts", { id: task, task_id: task, text: notes });
      await project.add("numbers", { number: i + 1, task_id: task });
      await project.add("comments", { id: randomUUID(), task_id: task, text: words.slice(0, COMMENT), created_at });
    }
  }
}
