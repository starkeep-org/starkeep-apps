/** Shared entries, with a refusal as an exception that carries the HTTP status. */
import {
  addSharedEntry,
  changeSharedEntry,
  deleteSharedEntry,
  keepSharedFile,
  listPeople,
  listSharedEntries,
  putSharedEntry,
  removeSharedFile,
  sharedFileLinks,
  startSharedFile,
  type NewSharedFile,
  type Person,
  type SharedDataCaller,
  type SharedDataResult,
  type SharedEntryQuery,
  type SharedFileResult,
} from "@starkeep/app-client";
import manifest from "../../starkeep.manifest.json" with { type: "json" };

export const APP_ID = manifest.id;

type Table = "projects" | "project_statuses" | "project_codes" | "members" | "tasks" | "numbers" | "parts" | "relations" | "comments" | "texts" | "attachments";
type Row = Readonly<Record<string, unknown>>;

export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Result<T> = SharedDataResult<T> | SharedFileResult<T>;

function valueOf<T>(result: Result<T>): T {
  if (result.ok) return result.value;
  if (result.cloudRequired) throw new Refusal(501, "Todo needs the cloud");
  if (result.reason === "missing") throw new Refusal(404, "Not found");
  if (result.reason === "too-large") throw new Refusal(400, "The text or the file is too large");
  if (result.reason === "full") throw new Refusal(409, "The files of Todo already hold 1 GB, which is the most");
  if (result.reason === "not-arrived") throw new Refusal(409, "The file did not arrive");
  throw new Refusal(result.status, result.error);
}

/** The cloud takes at most this many values in one `in` here, so an address stays short. */
const IDS_PER_REQUEST = 50;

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

export function storeFor(caller: SharedDataCaller) {
  async function list<T>(table: Table, where: Row, order?: SharedEntryQuery["order"]): Promise<T[]> {
    const entries: unknown[] = [];
    let pageToken: string | null = null;
    do {
      const query: SharedEntryQuery = { where, limit: 500, pageToken, ...(order ? { order } : {}) };
      const page = await valueWhenFree(() => listSharedEntries(APP_ID, table, caller, query));
      entries.push(...page.entries);
      pageToken = page.pageToken;
    } while (pageToken);
    return entries as T[];
  }

  return {
    list,
    /** The entries whose column holds one of the values. */
    async listIn<T>(table: Table, column: string, values: Iterable<string>): Promise<T[]> {
      const all = [...new Set(values)];
      const found: T[] = [];
      for (let i = 0; i < all.length; i += IDS_PER_REQUEST) {
        found.push(...(await list<T>(table, { [column]: { in: all.slice(i, i + IDS_PER_REQUEST) } })));
      }
      return found;
    },
    add: async (table: Table, row: Row) => valueWhenFree(() => addSharedEntry(APP_ID, table, row, caller)),
    put: async (table: Table, row: Row) => valueWhenFree(() => putSharedEntry(APP_ID, table, row, caller)),
    change: async (table: Table, key: Row, patch: Row) =>
      valueWhenFree(() => changeSharedEntry(APP_ID, table, key, patch, caller)),
    /** An entry that is already gone counts as removed. The cloud refuses that in a table with the rule "author". */
    remove: async (table: Table, key: Row): Promise<void> => {
      await valueWhenFree(() => deleteSharedEntry(APP_ID, table, key, caller)).catch((err: unknown) => {
        if (!(err instanceof Refusal && err.status === 404)) throw err;
      });
    },
    startFile: async (file: NewSharedFile) => valueWhenFree(() => startSharedFile(APP_ID, file, caller)),
    keepFile: async (id: string) => valueWhenFree(() => keepSharedFile(APP_ID, id, caller)),
    linksOf: async (files: readonly { id: string; name: string }[]) =>
      files.length > 0 ? valueWhenFree(() => sharedFileLinks(APP_ID, files, caller)) : {},
    /** A file that is already gone counts as removed. */
    removeFile: async (id: string): Promise<void> => {
      await valueWhenFree(() => removeSharedFile(APP_ID, id, caller)).catch((err: unknown) => {
        if (!(err instanceof Refusal && err.status === 404)) throw err;
      });
    },
    people: async (ids?: readonly string[]): Promise<Person[]> =>
      valueWhenFree(() => listPeople(APP_ID, caller, ids ? { ids } : {})),
  };
}

export type Store = ReturnType<typeof storeFor>;
