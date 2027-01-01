/**
 * Projects in memory, with the rights that Starkeep checks. `rows` and `task` write past
 * Todo's checks, as a page does whose copy was older than the cloud.
 */
import { Refusal, type Entries, type ProjectEntries, type Row, type Table } from "../src/entries";

interface Place {
  owner: string;
  people: Map<string, "read" | "write">;
  tables: Map<Table, Row[]>;
}
const TABLES: Table[] = ["projects", "tasks", "numbers", "relations", "comments", "texts", "attachments"];
const KEYS: Partial<Record<Table, string[]>> = { numbers: ["number"], relations: ["a", "b"] };
/** The tables with the rule "author" in the manifest. */
const BY_AUTHOR: Table[] = ["projects", "comments"];

export class Cloud {
  readonly places = new Map<string, Place>();
  reads: Table[] = [];

  create(id: string, owner: string, people: Record<string, "read" | "write"> = {}, about: Row = {}): void {
    this.places.set(id, { owner, people: new Map(Object.entries(people)), tables: new Map(TABLES.map((table) => [table, []])) });
    this.rows(id, "projects").push({ id: "about", name: id, code: "CODE", statuses: null, created_by: owner, ...about });
  }
  rows(project: string, table: Table): Row[] {
    return this.places.get(project)!.tables.get(table)!;
  }
  /** Adds a task without a check. */
  task(project: string, id: string, fields: Row = {}): void {
    const at = `2026-01-01T00:00:00.${String(this.rows(project, "tasks").length).padStart(3, "0")}Z`;
    this.rows(project, "tasks").push({ id, title: id, status: "todo", assignee: null, parent_id: null, created_at: at, ...fields });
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
      projects: async () =>
        mine().map(([id, { owner, people }]) => ({ id, can: rightIn(id)!, owner, people: [...people].map(([p, can]) => ({ id: p, can })) })),
      people: async () => [],
      listAll: async <T>(table: Table, where: Row = {}) => {
        this.reads.push(table);
        return mine().flatMap(([id]) =>
          this.rows(id, table).filter((row) => matches(row, where)).map((row) => ({ ...row, group_id: id }))) as (T & { group_id: string })[];
      },
      in: (project): ProjectEntries => {
        const read = (table: Table) => {
          if (!rightIn(project)) throw new Refusal(404, "Not found", "no-group");
          return this.rows(project, table);
        };
        const write = (table: Table) => {
          const rows = read(table);
          if (rightIn(project) === "read") throw new Refusal(403, "You can only read this project", "read-only");
          return rows;
        };
        const held = (table: Table, key: Row) => {
          const row = write(table).find((each) => (KEYS[table] ?? ["id"]).every((col) => each[col] === key[col]));
          return row as Record<string, unknown> | undefined;
        };
        const check = (allowed: boolean) => {
          if (!allowed) throw new Refusal(403, "Only the author can change this", "not-author");
        };
        const add = async (table: Table, row: Row) => {
          if (held(table, row)) return { added: false };
          write(table).push({ ...row, created_by: person });
          return { added: true };
        };
        return {
          list: async <T>(table: Table, where: Row = {}) => {
            this.reads.push(table);
            return read(table).filter((row) => matches(row, where)) as T[];
          },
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
            check(!BY_AUTHOR.includes(table) || old["created_by"] === person || rightIn(project) === "owner");
            write(table).splice(write(table).indexOf(old), 1);
          },
          names: async () => [],
        };
      },
    };
  }
}
