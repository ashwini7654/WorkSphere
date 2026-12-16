import type { Database, Query } from "./database.js";
import type { Kind } from "./validation.js";
import { indexTask } from "./search.js";
export type Row = { id: string; version: number; [key: string]: unknown };
type Table = Kind | "activity" | "ai_requests";
const quote = (key: string) => '"' + key.replaceAll('"', '""') + '"';
export class Repository {
  constructor(
    public db: Database,
    public user: string,
    public enabled = true,
    private q: Query = db,
  ) {}
  transaction<T>(fn: (repo: Repository) => Promise<T>) {
    return this.db.transaction((tx) =>
      fn(new Repository(this.db, this.user, this.enabled, tx)),
    );
  }
  async get(t: string, k: Kind, id: string): Promise<Row | undefined> {
    const { rows } = await this.q.query(
      "SELECT to_jsonb(r)-'tenant'-'seq' AS data FROM " +
        k +
        " r WHERE tenant=$1 AND id=$2 FOR UPDATE",
      [t, id],
    );
    return rows[0]?.data;
  }
  async rows(
    t: string,
    k: Table,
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
  ): Promise<Row[]> {
    const { rows } = await this.q.query(
      `SELECT to_jsonb(r)-'tenant'-'seq' AS data FROM ${k} r WHERE tenant=$1 AND ($2::text IS NULL OR to_jsonb(r)->>'projectId'=$2) AND ($3::text IS NULL OR to_jsonb(r)->>'taskId'=$3) ORDER BY seq DESC LIMIT $4 OFFSET $5`,
      [t, projectId ?? null, taskId ?? null, limit, offset],
    );
    return rows.map((r) => r.data);
  }
  async references(t: string, child: string, key: string, id: string) {
    return (
      await this.q.query(
        "SELECT 1 FROM " +
          quote(child) +
          " WHERE tenant=$1 AND " +
          quote(key) +
          "=$2 LIMIT 1",
        [t, id],
      )
    ).rows.length;
  }
  async log(t: string, k: Table, fields: object) {
    const values = [t, ...Object.values(fields)];
    await this.q.query(
      "INSERT INTO " +
        k +
        "(tenant," +
        Object.keys(fields).map(quote).join(",") +
        ") VALUES(" +
        values.map((_, i) => "$" + (i + 1)).join(",") +
        ")",
      values,
    );
  }
  async save(t: string, k: Kind, row: Row, requestId: string, remove = false) {
    if (remove)
      await this.q.query("DELETE FROM " + k + " WHERE tenant=$1 AND id=$2", [
        t,
        row.id,
      ]);
    else if (row.version === 1) await this.log(t, k, row);
    else
      await this.q.query(
        "UPDATE " +
          k +
          " SET " +
          Object.keys(row)
            .map((key, i) => quote(key) + "=$" + (i + 3))
            .join(",") +
          " WHERE tenant=$1 AND id=$2",
        [t, row.id, ...Object.values(row)],
      );
    if (k === "organizations" && row.version === 1) {
      await this.q.query(
        "INSERT INTO users VALUES($1,$2) ON CONFLICT(id) DO NOTHING",
        [this.user, this.user + "@example.invalid"],
      );
      await this.q.query(
        "INSERT INTO memberships(tenant,user_id,role) VALUES($1,$2,'owner')",
        [t, this.user],
      );
    }
    if (k === "tasks" && !remove && this.enabled) {
      await this.q.query("SAVEPOINT indexing");
      try {
        await indexTask(this.q, t, row.id, String(row.title), row.version);
      } catch {
        await this.q.query("ROLLBACK TO SAVEPOINT indexing");
        console.warn("Task indexing failed", requestId);
      }
      await this.q.query("RELEASE SAVEPOINT indexing");
    }
    await this.log(t, "activity", {
      requestId,
      kind: k,
      recordId: row.id,
      version: row.version,
      action: remove ? "deleted" : row.version === 1 ? "created" : "updated",
    });
  }
}
