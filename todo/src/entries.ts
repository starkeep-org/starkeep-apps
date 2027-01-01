/**
 * What the checks of `work.ts` need of a store for teams and their entries. A team
 * is a group of Starkeep. Free of a runtime import, so the server and a page can share it.
 */
import type { AppGroup, Person } from "@starkeep/app-client";

export type Table = "teams" | "projects" | "tasks" | "numbers" | "relations" | "comments" | "texts" | "attachments";
export type Row = Readonly<Record<string, unknown>>;
/** An entry of a read over all teams, with the ID of its team. */
export type InTeam<T> = T & { group_id: string };

/** A refusal as an exception that carries the HTTP status. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly reason?: string,
  ) {
    super(message);
  }
}

/** The entries of one team. Starkeep checks the person's right at each call. */
export interface TeamEntries {
  list<T>(table: Table, where?: Row): Promise<T[]>;
  /** Keeps an entry that exists. `added` says whether this call added it. */
  add(table: Table, row: Row): Promise<{ added: boolean }>;
  put(table: Table, row: Row): Promise<unknown>;
  change(table: Table, key: Row, patch: Row): Promise<unknown>;
  /** An entry that is already gone counts as removed. */
  remove(table: Table, key: Row): Promise<void>;
  /** The names of people who are on the team's list or added an entry to it. */
  names(ids: readonly string[]): Promise<Person[]>;
}

export interface Entries {
  /** The teams of the person, with the person's right, the owner and the other people. */
  teams(): Promise<AppGroup[]>;
  /** The entries of one table in all teams of the person. */
  listAll<T>(table: Table, where?: Row): Promise<InTeam<T>[]>;
  in(team: string): TeamEntries;
  /** The people with a name who use Todo, whom an owner can pick. */
  people(): Promise<Person[]>;
}
