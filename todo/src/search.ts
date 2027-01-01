import { labelOf, shortIdOf, statusOf, type Everything, type Found, type Team, type Task } from "./shared";

export interface Hit {
  task: Task;
  team: string;
  done: boolean;
  /** The text around the match, when the title does not hold every word. */
  excerpt: string | null;
}

const EXCERPT_LENGTH = 90;

export const wordsOf = (query: string): string[] => query.toLocaleLowerCase().split(/\s+/).filter(Boolean);

/** The tasks whose title, notes, comments, file names and project together hold every word of the query. */
export function search(all: Everything, query: string, found: Found): Hit[] {
  const words = wordsOf(query);
  if (words.length === 0) return [];
  const teams = new Map(all.teams.map((team) => [team.id, team]));
  const projectOf = ({ team_id, project_id }: Task) => all.projects.find((p) => p.id === project_id && p.team_id === team_id);
  const filesOf = Map.groupBy(all.attachments, (file) => file.task_id);
  const hits = all.tasks.flatMap((task) => {
    const team = teams.get(task.team_id);
    if (!team) return [];
    const title = headOf(team, task);
    const names = [projectOf(task)?.name ?? "", ...(filesOf.get(task.id) ?? []).map((file) => file.name)];
    const around = (word: string) => found[task.team_id]?.[task.id]?.[word] ?? excerptOf(names, word);
    if (!words.every((word) => title.includes(word) || around(word) !== null)) return [];
    const missing = words.find((word) => !title.includes(word));
    const excerpt = missing === undefined ? null : around(missing);
    return [{ task, team: team.name, done: statusOf(team.statuses, task.status).done, excerpt }];
  });
  // The task with this very ID comes first, then a match in the title, and an open task before a finished one.
  const rank = (hit: Hit) =>
    labelOf(teams.get(hit.task.team_id), hit.task).toLocaleLowerCase() === words.join(" ")
      ? -1
      : (hit.excerpt === null ? 0 : 1) + (hit.done ? 2 : 0);
  return hits.sort((a, b) => rank(a) - rank(b));
}

/** The ID and the title in lower case. The short ID stays, so a person who noted it still finds the task. */
export const headOf = (team: Team | undefined, task: Task): string =>
  `${labelOf(team, task)} ${shortIdOf(task)} ${task.title}`.toLocaleLowerCase();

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
