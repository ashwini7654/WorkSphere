import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
export type Row = { id: string; version: number; [key: string]: unknown };
export class Repository {
  db: DatabaseSync;
  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS records(tenant TEXT,kind TEXT,id TEXT,data TEXT,PRIMARY KEY(tenant,kind,id))",
    );
  }
  get(t: string, k: string, id: string): Row | undefined {
    const r = this.db
      .prepare("SELECT data FROM records WHERE tenant=? AND kind=? AND id=?")
      .get(t, k, id);
    return r && JSON.parse(String(r.data));
  }
  rows(
    t: string,
    k: string,
    {
      limit = 25,
      offset = 0,
      projectId,
      taskId,
    }: {
      limit?: number;
      offset?: number;
      projectId?: string;
      taskId?: string;
    } = {},
  ): Row[] {
    return this.db
      .prepare(
        "SELECT data FROM records WHERE tenant=? AND kind=? AND (? IS NULL OR json_extract(data,'$.projectId')=?) AND (? IS NULL OR json_extract(data,'$.taskId')=?) ORDER BY rowid DESC LIMIT ? OFFSET ?",
      )
      .all(
        t,
        k,
        projectId ?? null,
        projectId ?? null,
        taskId ?? null,
        taskId ?? null,
        limit,
        offset,
      )
      .map((r) => JSON.parse(String(r.data)));
  }
  log(t: string, k: string, fields: object) {
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO records VALUES(?,?,?,?)")
      .run(
        t,
        k,
        id,
        JSON.stringify({ id, at: new Date().toISOString(), ...fields }),
      );
  }
  references(t: string, child: string, key: string, id: string) {
    return this.db
      .prepare(
        "SELECT 1 FROM records WHERE tenant=? AND kind=? AND json_extract(data,?)=?",
      )
      .get(t, child, "$." + key, id);
  }
  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  save(t: string, k: string, row: Row, requestId: string, remove = false) {
    if (remove)
      this.db
        .prepare("DELETE FROM records WHERE tenant=? AND kind=? AND id=?")
        .run(t, k, row.id);
    else
      this.db
        .prepare(
          "INSERT INTO records VALUES(?,?,?,?) ON CONFLICT(tenant,kind,id) DO UPDATE SET data=excluded.data",
        )
        .run(t, k, row.id, JSON.stringify(row));
    this.log(t, "activity", {
      requestId,
      kind: k,
      recordId: row.id,
      version: row.version,
      action: remove ? "deleted" : row.version === 1 ? "created" : "updated",
    });
  }
}
