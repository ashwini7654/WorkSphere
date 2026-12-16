import { recordChange } from "./jobs.js";
import type { Database, Query } from "./database.js";
import { Fault, type Kind } from "./validation.js";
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
  async claim(t: string, id: string) {
    return (
      await this.q.query(
        `UPDATE proposals p SET approved_by=$3,approved_at=now()
 WHERE p.id=$1 AND tenant=$2 AND approved_at IS NULL AND requested_by=$3 AND created_at>now()-interval '15 minutes'
 AND EXISTS(SELECT 1 FROM documents d JOIN memberships m USING(tenant)
 WHERE d.tenant=p.tenant AND d.task_id=p.task_id AND d.revoked_at IS NULL AND d.expires_at>now()
 AND m.user_id=$3 AND m.revoked_at IS NULL AND m.role IN ('manager','owner')) RETURNING task_id,version`,
        [id, t, this.user],
      )
    ).rows[0];
  }
  async assertMember(tenant: string, user: string) {
    if (
      !(
        await this.q.query(
          "SELECT 1 FROM memberships WHERE tenant=$1 AND user_id=$2 AND revoked_at IS NULL AND role <> 'auditor' FOR SHARE",
          [tenant, user],
        )
      ).rows.length
    )
      throw new Fault(400, "Invalid assignee");
  }
  async save(
    t: string,
    k: Kind,
    row: Row,
    requestId: string,
    remove = false,
    previousDone?: unknown,
  ) {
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
    if (k === "tasks" || k === "projects")
      await recordChange(
        this.q,
        t,
        k,
        row.id,
        k === "tasks" ? String(row.projectId) : row.id,
        remove ? "deleted" : row.version === 1 ? "created" : "updated",
        row.version,
      );
    await this.log(t, "activity", {
      completed:
        k === "tasks" && !remove && previousDone !== row.done ? row.done : null,
      actor: this.user,
      requestId,
      kind: k,
      recordId: row.id,
      version: row.version,
      action: remove ? "deleted" : row.version === 1 ? "created" : "updated",
    });
  }
}
