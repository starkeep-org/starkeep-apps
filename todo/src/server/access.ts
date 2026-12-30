/**
 * Who may read and write a project. Starkeep lets this server read every shared
 * entry for every user of the app, so these checks alone keep a project private.
 */
import { Refusal, type Store } from "./store";

export type Access = "owner" | "write" | "read";

export interface ProjectRow {
  id: string;
  name: string;
  /** JSON of the project's own statuses, or null while the project keeps the default ones. */
  statuses: string | null;
  created_by: string;
}

export interface MemberRow {
  project_id: string;
  person_id: string;
  can_write: boolean;
}

export const membersOf = (store: Store, project: ProjectRow): Promise<MemberRow[]> =>
  store.list<MemberRow>("members", { project_id: project.id });

export async function readableProjects(
  store: Store,
  me: string,
): Promise<{ project: ProjectRow; access: Access }[]> {
  const [own, mine] = await Promise.all([
    store.list<ProjectRow>("projects", { created_by: me }),
    store.list<MemberRow>("members", { person_id: me }),
  ]);
  const shared = await store.listIn<ProjectRow>("projects", "id", mine.map((m) => m.project_id));
  return [
    ...own.map((project) => ({ project, access: "owner" as const })),
    ...shared.flatMap((project) => {
      const member = mine.find((m) => m.project_id === project.id);
      return member ? [{ project, access: member.can_write ? ("write" as const) : ("read" as const) }] : [];
    }),
  ];
}

const RANK: Record<Access, number> = { read: 0, write: 1, owner: 2 };

/**
 * The project, for a person with at least this access. A person who cannot read
 * the project gets the same answer as for a project that does not exist.
 */
export async function requireAccess(
  store: Store,
  me: string,
  projectId: string,
  needed: Access,
): Promise<ProjectRow> {
  const [project] = await store.list<ProjectRow>("projects", { id: projectId });
  if (!project) throw new Refusal(404, "Not found");
  let access: Access | null = project.created_by === me ? "owner" : null;
  if (!access) {
    const [member] = await store.list<MemberRow>("members", { project_id: projectId, person_id: me });
    if (member) access = member.can_write ? "write" : "read";
  }
  if (!access) throw new Refusal(404, "Not found");
  if (RANK[access] < RANK[needed]) {
    throw new Refusal(403, needed === "owner" ? "Only the owner can change this" : "You can only read this project");
  }
  return project;
}
