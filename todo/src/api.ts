/**
 * Everything that the page does for a person. Work on teams goes to Starkeep: the browser's
 * copy answers it, and the cloud where the browser has no copy. Files and the first team
 * go to Todo's server.
 */
import type { OfflineData } from "@starkeep/app-client/browser";
import * as sharedData from "@starkeep/app-client/browser/shared-data";
import manifest from "../starkeep.manifest.json" with { type: "json" };
import { entriesFor, NoConnection, Refusal } from "./entries";
import {
  ATTACHMENT_TYPES,
  MARKDOWN,
  type Everything,
  type Found,
  type Project,
  type Task,
  type TaskChange,
  type Texts,
} from "./shared";
import * as work from "./work";

/** A task as its address names it. Todo looks for the task in this team alone. */
type TaskIn = Pick<Task, "id" | "team_id">;

export interface PageOf {
  me: string;
  /** The client of the browser's copy. */
  copy: sharedData.CopyCaller["copy"];
  /** One request to Todo's server. */
  send<T>(method: string, path: string, body?: unknown): Promise<T>;
  /** How many changes of this browser the cloud does not have. */
  waiting(): number;
  /** Sends the waiting changes and brings what is new. "complete" says that the cloud has each change from before the call. */
  sync: OfflineData["sync"];
}

export function apiFor({ me, copy, send, waiting, sync }: PageOf) {
  const store = entriesFor(sharedData, manifest.id, { copy });
  const at = (task: TaskIn) => ({ team: task.team_id, id: task.id });
  const path = ({ team_id, id }: TaskIn) => `teams/${encodeURIComponent(team_id)}/tasks/${encodeURIComponent(id)}`;
  /** Says what the person needs a connection for. */
  const online = <T>(what: string, run: () => Promise<T>): Promise<T> =>
    run().catch((err: unknown) => {
      throw err instanceof NoConnection ? new NoConnection(`You need a connection to ${what}.`) : err;
    });

  /** Changes a team or its people, and waits until the browser's copy knows. A page that opens before would show what was there. */
  const inCloud = (what: string, run: () => Promise<unknown>): Promise<void> =>
    online(what, async () => {
      await run();
      // The cloud has the change, whatever becomes of this sync. The copy makes another one by itself.
      await sync().catch(() => null);
    });

  return {
    all: (): Promise<Everything> => work.everything(store, me),
    textsOf: (task: TaskIn): Promise<Texts> => work.textsOf(store, task.team_id, task.id),
    find: (query: string): Promise<Found> => work.find(store, query),

    /** Creates the first team of a person who never had one. */
    addFirstTeam: () => send<{ created: boolean }>("POST", "first-team"),
    addTeam: (team: { id: string; name: string }) => inCloud("create a team", () => work.addTeam(store, me, team)),
    deleteTeam: (team: string) => inCloud("delete a team", () => store.deleteTeam(team)),
    setMember: (team: string, person: string, canWrite: boolean) =>
      inCloud("share a team", () => store.setPerson(team, person, canWrite ? "write" : "read")),
    removeMember: (team: string, person: string) => inCloud("share a team", () => store.removePerson(team, person)),

    renameTeam: (team: string, name: string) => work.renameTeam(store, team, name),
    setCode: (team: string, code: string) => work.setCode(store, team, me, code),
    addStatus: (team: string, status: { id: string; name: string }) => work.addStatus(store, team, status),
    renameStatus: (team: string, id: string, name: string) => work.renameStatus(store, team, id, name),
    finishStatus: (team: string, id: string, done: boolean) => work.finishStatus(store, team, id, done),
    /** Moves the status before another one, or behind all with null. */
    moveStatus: (team: string, id: string, before: string | null) => work.moveStatus(store, team, id, before),
    removeStatus: (team: string, id: string) => work.removeStatus(store, team, id),
    setStart: (team: string, id: string) => work.setStart(store, team, id),
    addProject: ({ team_id, ...project }: Project) => work.addProject(store, team_id, project),
    renameProject: ({ team_id, id }: Project, name: string) => work.renameProject(store, team_id, id, name),
    deleteProject: ({ team_id, id }: Project) => work.deleteProject(store, team_id, id),
    addTask: (team: string, task: { id: string; title: string } & TaskChange) => work.addTask(store, team, task),
    changeTask: (task: TaskIn, change: TaskChange) => work.changeTask(store, task.team_id, task.id, change),
    deleteTask: (task: TaskIn) => work.deleteTask(store, task.team_id, task.id),
    relate: (task: TaskIn, other: TaskIn) => work.relate(store, at(task), at(other)),
    unrelate: (task: TaskIn, other: TaskIn) => work.unrelate(store, at(task), at(other)),
    addComment: (task: TaskIn, comment: { id: string; text: string }) =>
      work.addComment(store, task.team_id, task.id, comment),
    deleteComment: (team: string, comment: string) => work.deleteComment(store, team, comment),
    deleteAttachment: (team: string, attachment: string) => work.deleteAttachment(store, team, attachment),
    forget: (team: string, changes: readonly string[]) => work.forget(store, team, changes),

    filesOf: (task: TaskIn) => send<{ links: Record<string, string> }>("GET", `${path(task)}/files`),
    /** The page sends the bytes to Starkeep, and then tells the server about them. */
    addAttachment: (task: TaskIn, file: File) =>
      online("add a file", async () => {
        const type = /\.(md|markdown)$/i.test(file.name) ? MARKDOWN : file.type;
        if (!ATTACHMENT_TYPES.includes(type)) throw new Refusal(400, "Only images and Markdown files.");
        // The server looks for the task in the cloud, which may not have it yet.
        if (waiting() > 0 && (await sync()) !== "complete" && waiting() > 0) throw new NoConnection();
        const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
        const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        const started = await send<{ id: string; upload: { url: string; headers: Record<string, string> } }>(
          "POST",
          `${path(task)}/uploads`,
          { type, size: file.size, hash },
        );
        const { url, headers } = started.upload;
        const res = await fetch(url, { method: "PUT", headers, body: file }).catch(() => Promise.reject(new NoConnection()));
        if (!res.ok) throw new Refusal(res.status, "The upload failed. Try again.");
        await send("POST", `${path(task)}/attachments`, { id: started.id, name: file.name });
        await sync();
      }),
  };
}
export type Api = ReturnType<typeof apiFor>;
