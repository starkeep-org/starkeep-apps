/**
 * Teams and their entries in Starkeep. A team is a group of Starkeep. The page names the
 * browser's copy as the caller, and Todo's server the signed-in person. Each hands in the
 * functions for it, because a page cannot load the ones of a server.
 */
import type { AppGroup, GroupRight, Person, RefusedChange, SharedDataRefusal, SharedDataResult, SharedEntryPage, SharedEntryQuery } from "@starkeep/app-client/browser/shared-data";

type PageCalls = typeof import("@starkeep/app-client/browser/shared-data");
/** The browser's copy alone has a list of refused changes, so a server has no function for it. */
type ForCopies = "listRefusedChanges" | "removeRefusedChange";
type Calls = Omit<PageCalls, ForCopies> & Partial<Pick<PageCalls, ForCopies>>;
/** The browser's copy, or a person for whom a server asks. */
type Caller = Parameters<Calls["listGroups"]>[1];

export type Table = "teams" | "statuses" | "projects" | "tasks" | "relations" | "comments" | "notes" | "attachments";
export type Row = Readonly<Record<string, unknown>>;
/** An entry that a new team starts with. */
export interface FirstEntry {
  table: Table;
  row: Row;
}
/** An entry of a read over all teams, with the ID of its team. */
export type InTeam<T> = T & { group_id: string };

/** A refusal as an exception that carries the HTTP status. Status 401 says that the session ended. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly reason?: string,
  ) {
    super(message);
  }
}

/** No answer came. A page says what needs the connection. */
export class NoConnection extends Error {}

/** The entries of one team. Starkeep checks the person's right at each call. */
export interface TeamEntries {
  list<T>(table: Table, where?: Row): Promise<T[]>;
  /** Keeps an entry that exists. */
  add(table: Table, row: Row): Promise<unknown>;
  put(table: Table, row: Row): Promise<unknown>;
  change(table: Table, key: Row, patch: Row): Promise<unknown>;
  /** An entry that is already gone counts as removed. */
  remove(table: Table, key: Row): Promise<void>;
  /** The names of people who are on the team's list or added an entry to it. */
  names(ids: readonly string[]): Promise<Person[]>;
  /** The changes of this browser that the cloud did not take. */
  refused(): Promise<RefusedChange[]>;
  /** Takes a change off the list of refused ones. */
  forget(id: string): Promise<unknown>;
}

export interface Entries {
  /** The teams of the person, with the person's right, the owner and the other people. */
  teams(): Promise<AppGroup[]>;
  /** Nobody ever sees the team without these entries. The same ID gives the same team again. */
  createTeam(id: string, entries: readonly FirstEntry[]): Promise<unknown>;
  deleteTeam(id: string): Promise<unknown>;
  setPerson(team: string, person: string, can: GroupRight): Promise<unknown>;
  removePerson(team: string, person: string): Promise<unknown>;
  /** The entries of one table in all teams of the person. */
  listAll<T>(table: Table, where?: Row): Promise<InTeam<T>[]>;
  in(team: string): TeamEntries;
  /** The people with a name who use Todo, whom an owner can pick. */
  people(): Promise<Person[]>;
}

/** A person outside a team gets the same answer as for a team that does not exist. */
const ANSWERS: Partial<Record<SharedDataRefusal | "full" | "not-arrived", [number, string]>> = {
  missing: [404, "Not found"],
  "no-group": [404, "Not found"],
  "parent-deleted": [409, "The task was deleted"],
  "not-allowed": [403, "You can no longer use Todo"],
  "not-stored": [507, "This browser has no space left"],
  "read-only": [403, "You can only read this team"],
  "not-owner": [403, "Only the owner can change this"],
  // The owner of a team adds its entries in `teams` and `statuses`. For a comment, `deleteComment` answers in its own words.
  "not-author": [403, "Only the owner can change this"],
  "group-exists": [409, "The ID is taken"],
  "too-large": [400, "The text or the file is too large"],
  full: [409, "The files of Todo already hold 1 GB, which is the most"],
  "not-arrived": [409, "The file did not arrive"],
};

/** What a call of Starkeep's client ends with, for entries and for files. */
type Result<T> =
  | Extract<SharedDataResult<T>, { ok: true } | { cloudRequired: true }>
  | { ok: false; cloudRequired: false; reason: SharedDataRefusal | "full" | "not-arrived"; status: number; error: string };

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
export async function valueWhenFree<T>(ask: () => Promise<Result<T>>): Promise<T> {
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

/** An entry or a file that is already gone counts as removed. A team that is gone is a refusal. */
export const unlessMissing = (err: unknown): void => {
  if (!(err instanceof Refusal && err.reason === "missing")) throw err;
};

export function entriesFor(calls: Calls, app: string, caller: Caller): Entries {
  return {
    teams: () => valueWhenFree(() => calls.listGroups(app, caller)),
    createTeam: (id, entries) => valueWhenFree(() => calls.createGroup(app, id, caller, { entries })),
    deleteTeam: (id) => valueWhenFree(() => calls.deleteGroup(app, id, caller)),
    setPerson: (team, person, can) => valueWhenFree(() => calls.setGroupMember(app, team, person, can, caller)),
    removePerson: (team, person) => valueWhenFree(() => calls.removeGroupMember(app, team, person, caller)),
    listAll: (table, where = {}) => allPages((query) => calls.listEntriesOfAllGroups(app, table, caller, query), where),
    people: () => valueWhenFree(() => calls.listPeople(app, caller)),
    in(group) {
      const inTeam = { ...caller, group };
      const copy = "copy" in inTeam ? inTeam : null;
      const { listRefusedChanges, removeRefusedChange } = calls;
      return {
        list: (table, where = {}) => allPages((query) => calls.listSharedEntries(app, table, inTeam, query), where),
        add: (table, row) => valueWhenFree(() => calls.addSharedEntry(app, table, row, inTeam)),
        put: (table, row) => valueWhenFree(() => calls.putSharedEntry(app, table, row, inTeam)),
        change: (table, key, patch) => valueWhenFree(() => calls.changeSharedEntry(app, table, key, patch, inTeam)),
        remove: (table, key) =>
          valueWhenFree(() => calls.deleteSharedEntry(app, table, key, inTeam)).then(() => {}, unlessMissing),
        names: (ids) => valueWhenFree(() => calls.listPeople(app, inTeam, { ids })),
        refused: async () => (copy && listRefusedChanges ? valueWhenFree(() => listRefusedChanges(app, copy)) : []),
        forget: async (id) => copy && removeRefusedChange && valueWhenFree(() => removeRefusedChange(app, id, copy)),
      };
    },
  };
}
