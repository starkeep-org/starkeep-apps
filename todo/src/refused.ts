/** What the page says about changes of this browser that the cloud did not take. */
import type { RefusedChange } from "@starkeep/app-client/browser/shared-data";
import type { Everything } from "./shared";

export type RefusedInTeam = RefusedChange & { team: string };

/** One line for all refused changes of one task or project, with one reason. */
export interface RefusedLine {
  team: string;
  /** The IDs of the refused changes. */
  changes: string[];
  /** The title of the task or the name of the project. Null when this page never saw it. */
  title: string | null;
  /** What follows the title. */
  text: string;
}

/** The titles of tasks and the names of projects that the page has shown, also of deleted ones. */
export type Titles = Map<string, string>;
const placeOf = (team: string, id: string) => `${team} ${id}`;

export function noteTitles(titles: Titles, { tasks, projects }: Pick<Everything, "tasks" | "projects">): void {
  for (const { team_id, id, title } of tasks) titles.set(placeOf(team_id, id), title);
  for (const { team_id, id, name } of projects) titles.set(placeOf(team_id, id), name);
}

const DELETED = "was deleted. Your change was not kept.";
/** By the code of the refusal. */
const TEXTS: Readonly<Record<string, string>> = {
  "after-deletion": DELETED,
  "parent-deleted": DELETED,
  "read-only": "was not saved. You can only read this team.",
  "not-author": "was not saved. Only the author can change this.",
  "entry-too-large": "was not saved. The text is too large.",
};

export function refusedLines(all: Pick<Everything, "refused" | "comments" | "attachments">, titles: Titles): RefusedLine[] {
  const lines = new Map<string, RefusedLine>();
  for (const { team, id, table, key, changes, code } of all.refused) {
    /** The tasks or the project that the change is about. */
    const about = ((): unknown[] => {
      if (table === "relations") return [key.a, key.b];
      if (table === "comments") return [changes.task_id ?? all.comments.find((comment) => comment.id === key.id)?.task_id];
      if (table === "attachments") return [changes.task_id ?? all.attachments.find((file) => file.id === key.id)?.task_id];
      return [table === "notes" ? key.task_id : key.id];
    })();
    const sent = changes.title ?? changes.name;
    const title = about.map((one) => titles.get(placeOf(team, String(one)))).find(Boolean) ?? (typeof sent === "string" ? sent : null);
    const text = TEXTS[code] ?? "was not saved.";
    const line = `${team} ${String(about[0])} ${text}`;
    const known = lines.get(line);
    if (known) known.changes.push(id);
    else lines.set(line, { team, changes: [id], title, text });
  }
  return [...lines.values()];
}
