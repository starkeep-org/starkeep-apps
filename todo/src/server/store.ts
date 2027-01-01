/** What Todo's server alone does: projects, people and files. */
import { createHmac } from "node:crypto";
import * as client from "@starkeep/app-client";
import type { AppGroup, NewSharedFile, SharedDataCaller } from "@starkeep/app-client";
import manifest from "../../starkeep.manifest.json" with { type: "json" };
import { entriesFor, Refusal, unlessMissing, valueWhenFree } from "../entries";

export const APP_ID = manifest.id;

export function storeFor(caller: SharedDataCaller) {
  const value = valueWhenFree(caller);
  const entries = entriesFor(client, APP_ID, caller);
  return {
    ...entries,
    /** The person's project with this ID, new or not. Null when the ID is taken, also by a deleted project. */
    createProject: async (id: string): Promise<AppGroup | null> =>
      value(() => client.createGroup(APP_ID, id, caller)).catch((err: unknown) => {
        if (err instanceof Refusal && err.reason === "group-exists") return null;
        throw err;
      }),
    /**
     * The ID of a person's first project. Two windows that load at once get the same
     * one. It rests on a secret of Todo's server, so nobody else can take it first.
     */
    async firstProjectOf(person: string): Promise<string> {
      const creds = caller.creds ?? (await client.loadAppCredentials(APP_ID));
      if (!creds) throw new Refusal(501, "Todo needs the cloud");
      const hex = createHmac("sha256", creds.hmacSecret).update(`todo first project v1\n${person}`).digest("hex");
      return `set-${hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5")}`;
    },
    in(project: string) {
      const inProject = { ...caller, group: project };
      return {
        ...entries.in(project),
        setPerson: async (person: string, can: "read" | "write") =>
          value(() => client.setGroupMember(APP_ID, project, person, can, caller)),
        removePerson: async (person: string) => value(() => client.removeGroupMember(APP_ID, project, person, caller)),
        startFile: async (file: NewSharedFile) => value(() => client.startSharedFile(APP_ID, file, inProject)),
        keepFile: async (id: string) => value(() => client.keepSharedFile(APP_ID, id, inProject)),
        linksOf: async (files: readonly { id: string; name: string }[]) =>
          files.length > 0 ? value(() => client.sharedFileLinks(APP_ID, files, inProject)) : {},
        removeFile: async (id: string): Promise<void> => {
          await value(() => client.removeSharedFile(APP_ID, id, inProject)).catch(unlessMissing);
        },
        /** The entries and the files of the project go with it. */
        deleteProject: async () => value(() => client.deleteGroup(APP_ID, project, caller)),
      };
    },
  };
}

export type Store = ReturnType<typeof storeFor>;
export type ProjectStore = ReturnType<Store["in"]>;
