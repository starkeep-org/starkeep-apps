/**
 * Photos' private tables, over the platform's own code and a real SQLite
 * database in memory.
 *
 * The tables come from Photos' manifest, as an install creates them. Each
 * request runs through the functions that both data servers use for
 * `/app-data/db/<table>`, so a write that the database refuses is refused here
 * too. A hand-written stand-in once accepted a partial album row that the
 * database refuses, and hid STA-377.
 *
 * The cloud keeps the same tables in Postgres. Both databases check a row's
 * NOT NULL columns before they look for an existing row with its key.
 */
import { DatabaseSync } from "node:sqlite";
import { createHLCClock, serializeHLC } from "@starkeep/protocol-primitives";
import {
  createAppSpecificFactory,
  queryParamsFrom,
  refuseMisplacedConditions,
  rowWriteResponse,
} from "@starkeep/shared-space-api";
import { MockObjectStorageAdapter, type RawDatabase } from "@starkeep/storage-adapter";
import {
  appSyncableTableName,
  initializeLocalSchema,
  registerAppSyncableNamespace,
  SqliteAppSyncableApplier,
  SqliteAppSyncableNamespaceStore,
  type AppSyncableDeclaration,
} from "@starkeep/storage-sqlite";

import manifest from "../starkeep.manifest.json";

type Row = Record<string, unknown>;

const DECLARED = manifest.infraRequirements.appSpecificSyncable as AppSyncableDeclaration;

export class PhotosTables {
  private readonly db = new DatabaseSync(":memory:") as unknown as RawDatabase;
  private readonly clock;
  private readonly applier: SqliteAppSyncableApplier;
  private readonly view;

  constructor(device = "device-a") {
    this.clock = createHLCClock({ nodeId: device });
    initializeLocalSchema(this.db);
    registerAppSyncableNamespace(this.db, "photos", DECLARED);
    const namespace = new SqliteAppSyncableNamespaceStore(this.db);
    this.applier = new SqliteAppSyncableApplier(this.db, namespace);
    this.view = createAppSpecificFactory({
      namespace,
      applier: this.applier,
      fileStorage: new MockObjectStorageAdapter(),
      clock: this.clock,
      userId: () => "local",
    })({ subjectType: "app", subjectId: "photos" })!;
  }

  /** Answer one `/app-data/db/<table>` request, as the data servers do. */
  async respond(url: URL, method: string, body: Row | null): Promise<Response> {
    const table = url.pathname.slice("/app-data/db/".length);
    try {
      if (method === "GET") {
        const page = await this.view.query(table, queryParamsFrom(url.searchParams));
        if (page.mode !== "rows") throw new Error("Photos asks for rows only");
        return Response.json({ rows: page.rows, truncated: page.truncated, page_token: page.pageToken });
      }
      if (method !== "POST" && method !== "PATCH" && method !== "DELETE") {
        return Response.json({ error: "Not found" }, { status: 404 });
      }
      refuseMisplacedConditions(method, body);
      const where = (body?.where ?? {}) as Row;
      const result =
        method === "POST"
          ? await this.view.insertRow(table, body!.row as Row)
          : method === "PATCH"
            ? await this.view.updateRow(table, where, body!.patch as Row)
            : await this.view.deleteRow(table, where);
      const answer = rowWriteResponse(method, result);
      return Response.json(answer.body, { status: answer.status });
    } catch (err) {
      return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
    }
  }

  /** Put a whole row in place, as sync or another device would. */
  put(table: string, row: Row): void {
    const timestamp = this.clock.now();
    this.applier.apply({
      timestamp,
      appId: "photos",
      table,
      op: "insert",
      row: { ...row, updated_at: serializeHLC(timestamp), deleted_at: null },
    });
  }

  /** Send every row of one table to another device, as a round of sync does. */
  async syncTo(other: PhotosTables, table: string): Promise<void> {
    const { rows } = await this.applier.scanSince("photos", table, {}, 1_000);
    for (const entry of rows) other.applier.apply(entry);
  }

  /** The stored rows of one table, as the database holds them. */
  rows(table: string): Row[] {
    return this.db.prepare(`SELECT * FROM ${appSyncableTableName("photos", table)}`).all() as Row[];
  }
}
