/**
 * Teams in memory, with the rights that Starkeep checks. `rows` and `task` write past
 * Todo's checks, as a page does whose copy was older than the cloud. What belongs to a
 * deleted task goes in Starkeep, so the checks in `try/` show it and this store does not.
 */
import { Refusal, type Entries, type FirstEntry, type TeamEntries, type Row, type Table } from "../src/entries";
import type { RefusedInTeam } from "../src/refused";
import { firstEntries } from "../src/work";

interface Place {
  owner: string;
  people: Map<string, "read" | "write">;
  tables: Map<Table, Row[]>;
}
const TABLES: Table[] = ["teams", "statuses", "projects", "tasks", "relations", "comments", "notes", "attachments"];
const keyOf = (table: Table): string[] => (table === "relations" ? ["a", "b"] : table === "notes" ? ["task_id"] : ["id"]);
/** The tables with the rule "author" in the manifest. */
const BY_AUTHOR: Table[] = ["teams", "statuses", "comments"];

export class Cloud {
  readonly places = new Map<string, Place>();
  /** The refused changes of this browser. */
  refused: RefusedInTeam[] = [];

  create(id: string, owner: string, people: Record<string, "read" | "write"> = {}, entries = firstEntries(id, "CODE")): void {
    this.places.set(id, { owner, people: new Map(Object.entries(people)), tables: new Map(TABLES.map((table) => [table, []])) });
    for (const { table, row } of entries) this.rows(id, table).push({ ...row, created_by: owner });
  }
  rows(team: string, table: Table): Row[] {
    return this.places.get(team)!.tables.get(table)!;
  }
  /** Adds a task without a check. */
  task(team: string, id: string, fields: Row = {}): void {
    const at = `2026-01-01T00:00:00.${String(this.rows(team, "tasks").length).padStart(3, "0")}Z`;
    this.rows(team, "tasks").push({ id, title: id, status: "todo", assignee: null, parent_id: null, created_at: at, ...fields });
  }

  as(person: string): Entries {
    const rightIn = (id: string) => {
      const place = this.places.get(id);
      return place && (place.owner === person ? "owner" : place.people.get(person));
    };
    const mine = () => [...this.places].filter(([id]) => rightIn(id));
    const matches = (row: Row, where: Row) =>
      Object.entries(where).every(([col, value]) =>
        typeof value === "object" && value !== null ? (value as { in: unknown[] }).in.includes(row[col]) : row[col] === value);
    return {
      teams: async () =>
        mine().map(([id, { owner, people }]) => ({ id, can: rightIn(id)!, owner, people: [...people].map(([p, can]) => ({ id: p, can })) })),
      createTeam: async (id, entries) => this.create(id, person, {}, [...entries]),
      deleteTeam: async (id) => this.places.delete(id),
      setPerson: async (team, other, can) => this.places.get(team)!.people.set(other, can),
      removePerson: async (team, other) => this.places.get(team)!.people.delete(other),
      people: async () => [],
      listAll: async <T>(table: Table, where: Row = {}) =>
        mine().flatMap(([id]) =>
          this.rows(id, table).filter((row) => matches(row, where)).map((row) => ({ ...row, group_id: id }))) as (T & { group_id: string })[],
      in: (team): TeamEntries => {
        const read = (table: Table) => {
          if (!rightIn(team)) throw new Refusal(404, "Not found", "no-group");
          return this.rows(team, table);
        };
        const write = (table: Table) => {
          const rows = read(table);
          if (rightIn(team) === "read") throw new Refusal(403, "You can only read this team", "read-only");
          return rows;
        };
        const held = (table: Table, key: Row) => {
          const row = write(table).find((each) => keyOf(table).every((col) => each[col] === key[col]));
          return row as Record<string, unknown> | undefined;
        };
        const check = (allowed: boolean) => {
          if (!allowed) throw new Refusal(403, "Only the author can change this", "not-author");
        };
        const add = async (table: Table, row: Row) => void (held(table, row) ?? write(table).push({ ...row, created_by: person }));
        return {
          list: async <T>(table: Table, where: Row = {}) => read(table).filter((row) => matches(row, where)) as T[],
          add,
          put: async (table, row) => {
            const old = held(table, row);
            if (old) Object.assign(old, row);
            else await add(table, row);
          },
          change: async (table, key, patch) => {
            const old = held(table, key);
            if (!old) throw new Refusal(404, "Not found", "missing");
            check(!BY_AUTHOR.includes(table) || old["created_by"] === person);
            Object.assign(old, patch);
          },
          remove: async (table, key) => {
            const old = held(table, key);
            if (!old) return;
            check(!BY_AUTHOR.includes(table) || old["created_by"] === person || rightIn(team) === "owner");
            write(table).splice(write(table).indexOf(old), 1);
          },
          names: async () => [],
          refused: async () => this.refused.filter((change) => change.team === team),
          forget: async (id) => (this.refused = this.refused.filter((change) => change.id !== id)),
        };
      },
    };
  }
}
