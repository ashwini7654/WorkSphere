import { once } from "node:events";
import type { RequestHandler } from "express";
import type { Database } from "./database.js";
import { Fault } from "./validation.js";

export function exportActivity(db: Database, enabled: boolean): RequestHandler {
  return async (_req, res) => {
    const { tenant, role } = res.locals;
    if (!["owner", "manager"].includes(role))
      throw new Fault(403, "Insufficient permissions");
    res.type("application/x-ndjson");
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    try {
      await db.transaction(async (tx) => {
        await tx.query(
          "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY",
        );
        let cursor = "0";
        while (!res.destroyed) {
          const { rows } = await tx.query(
            `SELECT a.seq, a.id AS event, a.tenant, t.id AS task, t."projectId" AS project,
 t.version,t.done,to_char(m.due,'YYYY-MM-DD') AS due,
 CASE WHEN $3 AND d.revoked_at IS NULL AND d.expires_at>now()
 AND d.source_version=t.version THEN t.title END AS title
 FROM activity a JOIN tasks t ON t.tenant=a.tenant AND t.id=a."recordId"
 LEFT JOIN milestones m ON m.tenant=t.tenant AND m.id=t."milestoneId"
 LEFT JOIN documents d ON d.tenant=t.tenant AND d.task_id=t.id
 WHERE a.tenant=$1 AND a.kind='tasks' AND a.seq>$2
 ORDER BY a.seq LIMIT 250`,
            [tenant, cursor, enabled && process.env.DISABLE_AI !== "true"],
          );
          if (!rows.length) break;
          for (const { seq, ...row } of rows) {
            if (res.destroyed) return;
            cursor = seq;
            if (!res.write(JSON.stringify(row) + "\n"))
              await once(res, "drain", { signal: abort.signal });
          }
        }
      });
      res.end();
    } catch (error) {
      if (res.headersSent || res.destroyed) res.destroy();
      else throw error;
    }
  };
}
