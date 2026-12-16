import type { Query } from "./database.js";
import { Router } from "express";
import { z } from "zod";
import { Fault } from "./validation.js";
import { search } from "./search.js";
import type { Repository } from "./repository.js";

export const plan = z.strictObject({
  projectId: z.uuid(),
  text: z.string().trim().min(1).max(128),
  requestId: z.uuid(),
});
const transition = z.strictObject({
  action: z.enum(["plan", "cancel", "approve"]),
});
const checkpoint = z.object({
  state: z.enum([
    "planned",
    "approval",
    "queued",
    "cancelled",
    "escalated",
    "failed",
  ]),
  project: z.uuid(),
  query: z.string().max(128),
  task: z.uuid().nullable(),
  recipient: z.uuid().nullable(),
  version: z.number().int().positive().nullable(),
  expired: z.boolean(),
});

export function followups(repo: Repository) {
  const router = Router();
  const db = repo.db;
  router.use((_, res, next) => {
    if (!repo.enabled) throw new Fault(503, "Retrieval disabled");
    if (!["manager", "owner"].includes(res.locals.role))
      throw new Fault(403, "Insufficient permissions");
    next();
  });
  router.post("/", async (req, res) => {
    const { tenant, user } = res.locals;
    res.json({ data: await draft(db, tenant, user, plan.parse(req.body)) });
  });
  router.get("/:id", async (req, res) => {
    const { rows } = await db.query(
      `SELECT f.id,f.project,f.task,f.recipient,f.version,f.state,f.approved_at,j.status AS delivery
 FROM followups f LEFT JOIN jobs j ON j.id=f.job WHERE f.tenant=$1 AND f.actor=$2 AND f.id=$3`,
      [res.locals.tenant, res.locals.user, z.uuid().parse(req.params.id)],
    );
    if (!rows.length) throw new Fault(404, "Run unavailable");
    res.json({ data: rows[0] });
  });
  router.post("/:id", async (req, res) => {
    const { tenant, user } = res.locals;
    const id = z.uuid().parse(req.params.id);
    const { action } = transition.parse(req.body);
    const data = await db.transaction(async (tx) => {
      const row = (
        await tx.query(
          `SELECT *,created<now()-interval '15 minutes' AS expired FROM followups WHERE tenant=$1 AND actor=$2 AND id=$3 FOR UPDATE`,
          [tenant, user, id],
        )
      ).rows[0];
      if (!row) throw new Fault(404, "Run unavailable");
      const run = checkpoint.parse(row);
      if (!["planned", "approval"].includes(run.state))
        return { id, state: run.state };
      const set = async (state: typeof run.state) => {
        await tx.query("UPDATE followups SET state=$2 WHERE id=$1", [
          id,
          state,
        ]);
        return { id, state };
      };
      if (action === "cancel") return set("cancelled");
      if (run.expired) return set("failed");
      if (action === "plan") {
        if (run.state === "approval") return { id, state: run.state };
        const matches = await search(
          tx,
          tenant,
          user,
          run.query,
          run.project,
          true,
        );
        // At most ten authorized matches. Prefer an overdue task with an active assignee.
        for (const candidate of matches
          .sort((a, b) => Number(b.overdue) - Number(a.overdue))
          .slice(0, 10)) {
          const task = z.uuid().parse(candidate.task_id);
          const { rows } = await tx.query(
            `UPDATE followups f SET state='approval',task=t.id,recipient=t."assigneeId",version=t.version
 FROM tasks t JOIN memberships m ON m.tenant=t.tenant AND m.user_id=t."assigneeId"
 WHERE f.id=$1 AND t.tenant=f.tenant AND t.id=$2 AND t.version=$3 AND NOT t.done AND m.revoked_at IS NULL
 RETURNING f.id,f.state,f.task,f.recipient,f.version`,
            [id, task, candidate.source_version],
          );
          if (rows.length) return rows[0];
        }
        return set("escalated");
      }
      if (run.state !== "approval")
        throw new Fault(409, "Review the plan first");
      const { rows } = await tx.query(
        `INSERT INTO jobs(tenant,kind,target,recipient,version,dedup)
 SELECT t.tenant,'followup',t.id,t."assigneeId",t.version,$1 FROM tasks t
 JOIN documents d ON d.tenant=t.tenant AND d.task_id=t.id
 WHERE t.tenant=$2 AND t.id=$3 AND t.version=$4 AND t."assigneeId"=$5 AND NOT t.done
 AND d.source_version=t.version AND d.revoked_at IS NULL AND d.expires_at>now() RETURNING id`,
        [id, tenant, run.task, run.version, run.recipient],
      );
      if (!rows.length) return set("failed");
      await tx.query(
        "UPDATE followups SET approved_at=now(),job=$2 WHERE id=$1",
        [id, rows[0].id],
      );
      return set("queued");
    });
    res.json({ data });
  });
  return router;
}

export async function draft(
  db: Query,
  tenant: string,
  user: string,
  input: z.infer<typeof plan>,
) {
  const { projectId, text, requestId } = input;
  const { rows } = await db.query(
    `INSERT INTO followups(tenant,actor,project,query,request_id,state)
 SELECT tenant,$2,id,$4,$5,'planned' FROM projects WHERE tenant=$1 AND id=$3
 ON CONFLICT(tenant,actor,request_id) DO UPDATE SET request_id=excluded.request_id
 WHERE followups.project=excluded.project AND followups.query=excluded.query RETURNING id,state`,
    [tenant, user, projectId, text, requestId],
  );
  if (!rows.length) throw new Fault(409, "Project or request unavailable");

  return rows[0];
}
