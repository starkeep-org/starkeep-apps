/**
 * Projects and their entries, with a refusal as an exception that carries the HTTP
 * status. A project is a group of Starkeep. The server and the page share this file:
 * the server hands in the functions that ask the cloud, and the page the ones that
 * work on its copy.
 */
import type { AppGroup, GroupEntry, Person, SharedDataCaller, SharedDataRefusal, SharedDataResult } from "@starkeep/app-client/browser/shared-data";
import type * as SharedData from "@starkeep/app-client/browser/shared-data";

export type Table = "projects" | "tasks" | "numbers" | "relations" | "comments" | "texts" | "attachments";
export type Row = Readonly<Record<string, unknown>>;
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

/** A person outside a project gets the same answer as for a project that does not exist. */
const ANSWERS: Partial<Record<SharedDataRefusal | "full" | "not-arrived", [number, string]>> = {
  missing: [404, "Not found"],
  "no-group": [404, "Not found"],
  "read-only": [403, "You can only read this project"],
  "not-owner": [403, "Only the owner can change this"],
  "not-author": [403, "Only the author or the project's owner can change this"],
  "group-exists": [409, "The ID is taken"],
  "too-large": [400, "The text or the file is too large"],
  full: [409, "The files of Todo already hold 1 GB, which is the most"],
  "not-arrived": [409, "The file did not arrive"],
};

/** The answer of a call about entries or files. */
export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; cloudRequired: true }
  | { ok: false; cloudRequired: false; reason: string; status: number; error: string };

function valueOf<T>(result: Result<T>): T {
  if (result.ok) return result.value;
  if (result.cloudRequired) throw new Refusal(501, "This needs a connection");
  const [status, message] = ANSWERS[result.reason as SharedDataRefusal] ?? [result.status, result.error];
  throw new Refusal(status, message, result.reason);
}

const WAITS_MS = [250, 750, 2000];

/**
 * Asks again when the cloud is busy, because it runs few functions at once. Every
 * write here may run twice: an ID is new, a change names its values, and a
 * repeated deletion succeeds. The copy of a page is never busy.
 */
export const valueWhenFree =
  (caller: SharedDataCaller) =>
  async <T>(ask: () => Promise<Result<T>>): Promise<T> => {
    for (const wait of caller.copy ? [] : WAITS_MS) {
      const result = await ask();
      const busy = !result.ok && !result.cloudRequired && (result.status === 503 || result.status === 429);
      if (!busy) return valueOf(result);
      await new Promise((done) => setTimeout(done, wait * (0.5 + Math.random())));
    }
    return valueOf(await ask());
  };

/** An entry or a file that is already gone counts as removed. A project that is gone is a refusal. */
export const unlessMissing = (err: unknown): void => {
  if (!(err instanceof Refusal && err.reason === "missing")) throw err;
};

type Calls = Pick<
  typeof SharedData,
  | "addSharedEntry"
  | "changeSharedEntry"
  | "deleteSharedEntry"
  | "listEntriesOfAllGroups"
  | "listGroups"
  | "listPeople"
  | "listSharedEntries"
  | "putSharedEntry"
>;
type Query = { where?: Row; limit?: number; pageToken?: string | null };

export function entriesFor(calls: Calls, appId: string, caller: SharedDataCaller) {
  const value = valueWhenFree(caller);
  const people = (from: SharedDataCaller, ids?: readonly string[]): Promise<Person[]> =>
    value(() => calls.listPeople(appId, from, ids ? { ids } : {}));
  async function allPages<T>(
    read: (query: Query) => Promise<SharedDataResult<{ entries: unknown[]; pageToken: string | null }>>,
    where: Row,
  ): Promise<T[]> {
    const entries: unknown[] = [];
    let pageToken: string | null = null;
    do {
      const query: Query = { where, limit: 500, pageToken };
      const page = await value(() => read(query));
      entries.push(...page.entries);
      pageToken = page.pageToken;
    } while (pageToken);
    return entries as T[];
  }

  return {
    /** The projects of the person, with the person's right, the owner and the other people. */
    projects: (): Promise<AppGroup[]> => value(() => calls.listGroups(appId, caller)),
    /** The entries of one table in all projects of the person. */
    listAll: <T>(table: Table, where: Row = {}): Promise<InProject<T>[]> =>
      allPages<InProject<T> & GroupEntry>((query) => calls.listEntriesOfAllGroups(appId, table, caller, query), where),
    /** One project. Starkeep checks the person's right in it at each call. */
    in(project: string) {
      const inProject = { ...caller, group: project };
      return {
        list: <T>(table: Table, where: Row = {}): Promise<T[]> =>
          allPages((query) => calls.listSharedEntries(appId, table, inProject, query), where),
        add: async (table: Table, row: Row) => value(() => calls.addSharedEntry(appId, table, row, inProject)),
        put: async (table: Table, row: Row) => value(() => calls.putSharedEntry(appId, table, row, inProject)),
        change: async (table: Table, key: Row, patch: Row) =>
          value(() => calls.changeSharedEntry(appId, table, key, patch, inProject)),
        remove: async (table: Table, key: Row): Promise<void> => {
          await value(() => calls.deleteSharedEntry(appId, table, key, inProject)).catch(unlessMissing);
        },
        /** The names of people who are on the project's list or added an entry to it. */
        names: (ids: readonly string[]) => people(inProject, ids),
      };
    },
    /** The people with a name who use Todo, whom an owner can pick. */
    people: () => people(caller),
  };
}

export type Entries = ReturnType<typeof entriesFor>;
export type ProjectEntries = ReturnType<Entries["in"]>;
