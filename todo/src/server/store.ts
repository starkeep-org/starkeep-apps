/** The teams of the signed-in person in the cloud, and the files of a team. */
import * as client from "@starkeep/app-client";
import type { NewSharedFile, SharedDataCaller } from "@starkeep/app-client";
import manifest from "../../starkeep.manifest.json" with { type: "json" };
import { entriesFor, unlessMissing, valueWhenFree, type Entries } from "../entries";

export const APP_ID = manifest.id;

export const storeFor = (caller: SharedDataCaller): Entries => entriesFor(client, APP_ID, caller);

/** The files of one team. Starkeep checks the person's right at each call. */
export function filesFor(caller: SharedDataCaller, group: string) {
  const inTeam = { ...caller, group };
  return {
    start: (file: NewSharedFile) => valueWhenFree(() => client.startSharedFile(APP_ID, file, inTeam)),
    keep: (id: string) => valueWhenFree(() => client.keepSharedFile(APP_ID, id, inTeam)),
    linksOf: async (files: readonly { id: string; name: string }[]) =>
      files.length > 0 ? valueWhenFree(() => client.sharedFileLinks(APP_ID, files, inTeam)) : {},
    remove: (id: string): Promise<void> =>
      valueWhenFree(() => client.removeSharedFile(APP_ID, id, inTeam)).then(() => {}, unlessMissing),
  };
}
