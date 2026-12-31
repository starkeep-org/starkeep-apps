import { labelOf, shortIdOf, statusOf, type Everything, type Found, type Project, type Task } from "./shared";

export interface Hit {
  task: Task;
  project: string;
  done: boolean;
  /** The text around the match, when the title does not hold every word. */
  excerpt: string | null;
}

const EXCERPT_LENGTH = 90;

export const wordsOf = (query: string): string[] => query.toLocaleLowerCase().split(/\s+/).filter(Boolean);

/** The tasks whose title, notes, comments and file names together hold every word of the query. */
export function search(all: Everything, query: string, found: Found): Hit[] {
  const words = wordsOf(query);
  if (words.length === 0) return [];
  const projects = new Map(all.projects.map((project) => [project.id, project]));
  const filesOf = Map.groupBy(all.attachments, (file) => file.task_id);
  const hits = all.tasks.flatMap((task) => {
    const project = projects.get(task.project_id);
    if (!project) return [];
    const title = headOf(project, task);
    const files = (filesOf.get(task.id) ?? []).map((file) => file.name);
    const around = (word: string) => found[task.project_id]?.[task.id]?.[word] ?? excerptOf(files, word);
    if (!words.every((word) => title.includes(word) || around(word) !== null)) return [];
    const missing = words.find((word) => !title.includes(word));
    const excerpt = missing === undefined ? null : around(missing);
    return [{ task, project: project.name, done: statusOf(project.statuses, task.status).done, excerpt }];
  });
  // The task with this very ID comes first, then a match in the title, and an open task before a finished one.
  const rank = (hit: Hit) =>
    labelOf(projects.get(hit.task.project_id), hit.task).toLocaleLowerCase() === words.join(" ")
      ? -1
      : (hit.excerpt === null ? 0 : 1) + (hit.done ? 2 : 0);
  return hits.sort((a, b) => rank(a) - rank(b));
}

/** The ID and the title in lower case. The short ID stays, so a person who noted it still finds the task. */
export const headOf = (project: Project | undefined, task: Task): string =>
  `${labelOf(project, task)} ${shortIdOf(task)} ${task.title}`.toLocaleLowerCase();

export function excerptOf(texts: string[], word: string): string | null {
  for (const text of texts) {
    const at = text.toLocaleLowerCase().indexOf(word);
    if (at < 0) continue;
    const from = Math.max(0, at - 30);
    const part = text.slice(from, from + EXCERPT_LENGTH).replace(/\s+/g, " ");
    return `${from > 0 ? "…" : ""}${part}${from + EXCERPT_LENGTH < text.length ? "…" : ""}`;
  }
  return null;
}
