import { Router } from "express";
import { z } from "zod";
import { setTimeout as delay } from "node:timers/promises";
import { permission } from "./auth.js";
import { Fault } from "./validation.js";
import type { Database } from "./database.js";

export function realtime(db: Database) {
  const router = Router();
  router.get("/events", async (req, res) => {
    const { tenant, session, generation, expires } = res.locals;
    let cursor = z
      .string()
      .regex(/^\d{1,18}$/)
      .parse(req.get("Last-Event-ID") ?? "0");
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    try {
      while (!res.destroyed && Date.now() < expires) {
        const active = await db.query(
          `SELECT 1 FROM sessions s JOIN memberships m USING(tenant,user_id)
 WHERE s.id=$1 AND s.generation=$2 AND s.revoked_at IS NULL AND s.expires_at>now() AND m.revoked_at IS NULL`,
          [session, generation],
        );
        if (!active.rows.length) break;
        const { rows } = await db.query(
          "SELECT seq,kind,record_id,project,action,version FROM work_events WHERE tenant=$1 AND seq>$2 ORDER BY seq LIMIT 100",
          [tenant, cursor],
        );
        if (!rows.length) res.write(": heartbeat\n\n");
        for (const event of rows) {
          cursor = event.seq;
          if (
            !res.write(
              "id: " +
                cursor +
                "\nevent: " +
                event.kind +
                "\ndata: " +
                JSON.stringify(event) +
                "\n\n",
            )
          )
            return res.end();
        }
        await delay(rows.length === 100 ? 10 : 1000);
      }
    } catch {
      res.destroy();
    } finally {
      if (!res.destroyed) res.end();
    }
  });
  router.get("/notifications", async (_, res) => {
    const { tenant, user } = res.locals;
    res.json({
      data: (
        await db.query(
          `SELECT i.at,j.id,j.kind,j.target,e.action,e.version FROM inbox i JOIN jobs j ON i.job=j.id AND i.tenant=j.tenant
 LEFT JOIN work_events e ON e.tenant=j.tenant AND j.kind='notification' AND e.seq::text=j.dedup
 WHERE i.tenant=$1 AND i.recipient=$2 ORDER BY i.at DESC LIMIT 100`,
          [tenant, user],
        )
      ).rows,
    });
  });
  router.get("/project-counts", async (_, res) => {
    res.json({
      data: (
        await db.query(
          "SELECT project,total,completed,updated FROM project_counts WHERE tenant=$1 ORDER BY updated DESC LIMIT 100",
          [res.locals.tenant],
        )
      ).rows,
    });
  });
  router.get("/jobs/dead", async (_, res) => {
    if (!["owner", "manager"].includes(res.locals.role))
      throw new Fault(403, "Insufficient permissions");
    res.json({
      data: (
        await db.query(
          "SELECT id,kind,target,generation FROM jobs WHERE tenant=$1 AND status='dead' LIMIT 100",
          [res.locals.tenant],
        )
      ).rows,
    });
  });
  router.post("/jobs/:id/retry", permission("jobs"), async (req, res) => {
    const { rows } = await db.query(
      "UPDATE jobs SET generation=generation+1,status='pending',next_dispatch=now() WHERE tenant=$1 AND id=$2 AND status='dead' RETURNING id,generation",
      [res.locals.tenant, z.uuid().parse(req.params.id)],
    );
    if (!rows.length) throw new Fault(409, "Job unavailable");
    res.status(202).json({ data: rows[0] });
  });
  return router;
}
