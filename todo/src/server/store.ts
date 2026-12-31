/** Projects and their entries, with a refusal as an exception that carries the HTTP status. A project is a group of Starkeep. */
import { createHmac } from "node:crypto";
import {
  addSharedEntry,
  changeSharedEntry,
  createGroup,
  deleteGroup,
  deleteSharedEntry,
  keepSharedFile,
  listEntriesOfAllGroups,
  listGroups,
  listPeople,
  listSharedEntries,
  loadAppCredentials,
  putSharedEntry,
  removeGroupMember,
  removeSharedFile,
  setGroupMember,
  sharedFileLinks,
  startSharedFile,
  type AppGroup,
  type NewSharedFile,
  type Person,
  type SharedDataCaller,
  type SharedDataRefusal,
  type SharedDataResult,
  type SharedEntryPage,
  type SharedEntryQuery,
  type SharedFileResult,
} from "@starkeep/app-client";
import manifest from "../../starkeep.manifest.json" with { type: "json" };
import { PROJECT_ID } from "../shared";

export const APP_ID = manifest.id;

type Table = "projects" | "tasks" | "numbers" | "relations" | "comments" | "texts" | "attachments";
type Row = Readonly<Record<string, unknown>>;
/** An entry of a read over all projects, with the ID of its project. */
export type InProject<T> = T & { group_id: string };

export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly reason?: string,
  ) {
    super(message);
  }
}

type Result<T> = SharedDataResult<T> | SharedFileResult<T>;

/** A person outside a project gets the same answer as for a project that does not exist. */
const ANSWERS: Partial<Record<SharedDataRefusal | "full" | "not-arrived", [number, string]>> = {
  missing: [404, "Not found"],
  "no-group": [404, "Not found"],
  "read-only": [403, "You can only read this project"],
  "not-owner": [403, "Only the owner can change this"],
  // Only the table `projects` has the rule "author", and the owner adds its entry.
  "not-author": [403, "Only the owner can change this"],
  "group-exists": [409, "The ID is taken"],
  "too-large": [400, "The text or the file is too large"],
  full: [409, "The files of Todo already hold 1 GB, which is the most"],
  "not-arrived": [409, "The file did not arrive"],
};

function valueOf<T>(result: Result<T>): T {
  if (result.ok) return result.value;
  if (result.cloudRequired) throw new Refusal(501, "Todo needs the cloud");
  const [status, message] = ANSWERS[result.reason] ?? [result.status, result.error];
  throw new Refusal(status, message, result.reason);
}

const WAITS_MS = [250, 750, 2000];

/**
 * Asks again when the cloud is busy, because it runs few functions at once. Every
 * write here may run twice: an ID is new, a change names its values, and a
 * repeated deletion succeeds.
 */
async function valueWhenFree<T>(ask: () => Promise<Result<T>>): Promise<T> {
  for (const wait of WAITS_MS) {
    const result = await ask();
    const busy = !result.ok && !result.cloudRequired && (result.status === 503 || result.status === 429);
    if (!busy) return valueOf(result);
    await new Promise((done) => setTimeout(done, wait * (0.5 + Math.random())));
  }
  return valueOf(await ask());
}

async function allPages<T>(
  read: (query: SharedEntryQuery) => Promise<SharedDataResult<SharedEntryPage>>,
  where: Row,
): Promise<T[]> {
  const entries: unknown[] = [];
  let pageToken: string | null = null;
  do {
    const query: SharedEntryQuery = { where, limit: 500, pageToken };
    const page = await valueWhenFree(() => read(query));
    entries.push(...page.entries);
    pageToken = page.pageToken;
  } while (pageToken);
  return entries as T[];
}

/** An entry or a file that is already gone counts as removed. A project that is gone is a refusal. */
const unlessMissing = (err: unknown): void => {
  if (!(err instanceof Refusal && err.reason === "missing")) throw err;
};

export function storeFor(caller: SharedDataCaller) {
  const people = (from: SharedDataCaller, ids?: readonly string[]): Promise<Person[]> =>
    valueWhenFree(() => listPeople(APP_ID, from, ids ? { ids } : {}));

  return {
    /** The projects of the person, with the person's right, the owner and the other people. */
    projects: (): Promise<AppGroup[]> => valueWhenFree(() => listGroups(APP_ID, caller)),
    /** The person's project with this ID, new or not. Null when the ID is taken, also by a deleted project. */
    createProject: async (id: string): Promise<AppGroup | null> =>
      valueWhenFree(() => createGroup(APP_ID, id, caller)).catch((err: unknown) => {
        if (err instanceof Refusal && err.reason === "group-exists") return null;
        throw err;
      }),
    /**
     * The ID of a person's first project. Two windows that load at once get the same
     * one. It rests on a secret of Todo's server, so nobody else can take it first.
     */
    async firstProjectOf(person: string): Promise<string> {
      const creds = caller.creds ?? (await loadAppCredentials(APP_ID));
      if (!creds) throw new Refusal(501, "Todo needs the cloud");
      const hex = createHmac("sha256", creds.hmacSecret).update(`todo first project v1\n${person}`).digest("hex");
      return `set-${hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5")}`;
    },
    /** The entries of one table in all projects of the person. */
    listAll: <T>(table: Table, where: Row = {}): Promise<InProject<T>[]> =>
      allPages((query) => listEntriesOfAllGroups(APP_ID, table, caller, query), where),
    /** One project. Starkeep checks the person's right in it at each call. */
    in(project: string) {
      // Starkeep also has an address that stands for all projects, and one for all users.
      if (!PROJECT_ID.test(project)) throw new Refusal(404, "Not found");
      const inProject = { ...caller, group: project };
      return {
        list: <T>(table: Table, where: Row = {}): Promise<T[]> =>
          allPages((query) => listSharedEntries(APP_ID, table, inProject, query), where),
        add: async (table: Table, row: Row) => valueWhenFree(() => addSharedEntry(APP_ID, table, row, inProject)),
        put: async (table: Table, row: Row) => valueWhenFree(() => putSharedEntry(APP_ID, table, row, inProject)),
        change: async (table: Table, key: Row, patch: Row) =>
          valueWhenFree(() => changeSharedEntry(APP_ID, table, key, patch, inProject)),
        remove: async (table: Table, key: Row): Promise<void> => {
          await valueWhenFree(() => deleteSharedEntry(APP_ID, table, key, inProject)).catch(unlessMissing);
        },
        setPerson: async (person: string, can: "read" | "write") =>
          valueWhenFree(() => setGroupMember(APP_ID, project, person, can, caller)),
        removePerson: async (person: string) =>
          valueWhenFree(() => removeGroupMember(APP_ID, project, person, caller)),
        /** The names of people who are on the project's list or added an entry to it. */
        names: (ids: readonly string[]) => people(inProject, ids),
        deleteProject: async () => valueWhenFree(() => deleteGroup(APP_ID, project, caller)),
      };
    },
    // Starkeep does not know to which project a file belongs. Check the person's right first.
    startFile: async (file: NewSharedFile) => valueWhenFree(() => startSharedFile(APP_ID, file, caller)),
    keepFile: async (id: string) => valueWhenFree(() => keepSharedFile(APP_ID, id, caller)),
    linksOf: async (files: readonly { id: string; name: string }[]) =>
      files.length > 0 ? valueWhenFree(() => sharedFileLinks(APP_ID, files, caller)) : {},
    removeFile: async (id: string): Promise<void> => {
      await valueWhenFree(() => removeSharedFile(APP_ID, id, caller)).catch(unlessMissing);
    },
    /** The people with a name who use Todo, whom an owner can pick. */
    people: () => people(caller),
  };
}

export type Store = ReturnType<typeof storeFor>;
export type ProjectStore = ReturnType<Store["in"]>;
