import type { Everything, Task } from "./shared";

export interface Hit {
  task: Task;
  project: string;
  /** The text around the match, when the title does not hold every word. */
  excerpt: string | null;
}

const EXCERPT_LENGTH = 90;

/** The tasks whose title, notes, comments and file names together hold every word of the query. */
export function search(all: Everything, query: string): Hit[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const projects = new Map(all.projects.map((project) => [project.id, project.name]));
  const hits = all.tasks.flatMap((task) => {
    const comments = all.comments.filter((comment) => comment.task_id === task.id);
    const files = all.attachments.filter((attachment) => attachment.task_id === task.id);
    const texts = [
      task.notes ?? "",
      ...comments.map((comment) => comment.text),
      ...files.map((file) => file.name),
    ];
    const title = task.title.toLocaleLowerCase();
    const whole = [title, ...texts.map((text) => text.toLocaleLowerCase())].join("\n");
    if (!words.every((word) => whole.includes(word))) return [];
    const missing = words.find((word) => !title.includes(word));
    const excerpt = missing === undefined ? null : excerptOf(texts, missing);
    return [{ task, project: projects.get(task.project_id) ?? "", excerpt }];
  });
  // A match in the title comes first, and an open task before a finished one.
  const rank = (hit: Hit) => (hit.excerpt === null ? 0 : 1) + (hit.task.status === "done" ? 2 : 0);
  return hits.sort((a, b) => rank(a) - rank(b));
}

function excerptOf(texts: string[], word: string): string | null {
  for (const text of texts) {
    const at = text.toLocaleLowerCase().indexOf(word);
    if (at < 0) continue;
    const from = Math.max(0, at - 30);
    const part = text.slice(from, from + EXCERPT_LENGTH).replace(/\s+/g, " ");
    return `${from > 0 ? "…" : ""}${part}${from + EXCERPT_LENGTH < text.length ? "…" : ""}`;
  }
  return null;
}
