import { Queue, Worker, type Job } from "bullmq";
import { z } from "zod";
import type { Database, Query } from "./database.js";

export async function recordChange(
  tx: Query,
  t: string,
  kind: string,
  id: string,
  project: string,
  action: string,
  version: number,
) {
  // Allocate cursors in commit order within a tenant.
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [t]);
  const event = (
    await tx.query(
      "INSERT INTO work_events(tenant,kind,record_id,project,action,version) VALUES($1,$2,$3,$4,$5,$6) RETURNING seq",
      [t, kind, id, project, action, version],
    )
  ).rows[0];
  await tx.query(
    "INSERT INTO jobs(tenant,kind,target,dedup) VALUES ($1,'notification',$2,$4),($1,'analytics',$3,$4)",
    [t, id, project, String(event.seq)],
  );
}

export async function schedule(db: Query) {
  await db.query(`INSERT INTO jobs(tenant,kind,target,recipient,dedup)
 SELECT t.tenant,'reminder',t.id,t."assigneeId",t.id::text||'/'||m.due::text
 FROM tasks t JOIN milestones m ON m.tenant=t.tenant AND m.id=t."milestoneId"
 WHERE NOT t.done AND t."assigneeId" IS NOT NULL AND m.due<=(now() AT TIME ZONE 'UTC')::date
 ON CONFLICT DO NOTHING`);
}

const payload = z.strictObject({
  id: z.uuid(),
  generation: z.number().int().nonnegative(),
});
export async function processJob(db: Database, data: unknown) {
  const { id, generation } = payload.parse(data);
  await db.transaction(async (tx) => {
    const j = (
      await tx.query(
        "SELECT * FROM jobs WHERE id=$1 AND generation=$2 AND status='pending' FOR UPDATE",
        [id, generation],
      )
    ).rows[0];
    if (!j) return;
    let skipped = false;
    if (j.kind === "analytics") {
      await tx.query(
        "SELECT id FROM projects WHERE tenant=$1 AND id=$2 FOR UPDATE",
        [j.tenant, j.target],
      );
      await tx.query(
        `INSERT INTO project_counts
 SELECT p.tenant,p.id,count(t.id),count(t.id) FILTER(WHERE t.done),clock_timestamp()
 FROM projects p LEFT JOIN tasks t ON p.tenant=t.tenant AND t."projectId"=p.id
 WHERE p.tenant=$1 AND p.id=$2 GROUP BY p.tenant,p.id
 ON CONFLICT(tenant,project) DO UPDATE SET total=excluded.total,completed=excluded.completed,updated=excluded.updated`,
        [j.tenant, j.target],
      );
    } else if (j.kind === "notification") {
      await tx.query(
        "INSERT INTO inbox SELECT tenant,user_id,$2,now() FROM memberships WHERE tenant=$1 AND revoked_at IS NULL ON CONFLICT DO NOTHING",
        [j.tenant, id],
      );
    } else {
      if (j.kind === "followup" && process.env.DISABLE_AI === "true")
        throw Error("Agent paused");
      const result = await tx.query(
        `INSERT INTO inbox
 SELECT t.tenant,m.user_id,$1,now() FROM tasks t
 JOIN memberships m ON m.tenant=t.tenant AND m.user_id=t."assigneeId"
 LEFT JOIN milestones l ON l.tenant=t.tenant AND l.id=t."milestoneId"
 WHERE t.tenant=$2 AND t.id=$3 AND NOT t.done AND m.user_id=$4 AND m.revoked_at IS NULL
 AND (($5='reminder' AND t.id::text||'/'||l.due::text=$6 AND l.due<=(now() AT TIME ZONE 'UTC')::date)
 OR ($5='followup' AND t.version=$7 AND EXISTS(
 SELECT 1 FROM followups f JOIN memberships a ON a.tenant=f.tenant AND a.user_id=f.actor
 JOIN documents d ON d.tenant=f.tenant AND d.task_id=f.task
 WHERE f.job=$1 AND f.tenant=t.tenant AND f.task=t.id AND f.approved_at IS NOT NULL
 AND a.role IN ('owner','manager') AND a.revoked_at IS NULL AND d.revoked_at IS NULL
 AND d.expires_at>now() AND d.source_version=t.version)))
 RETURNING job`,
        [id, j.tenant, j.target, j.recipient, j.kind, j.dedup, j.version],
      );
      skipped = !result.rows.length;
    }
    await tx.query("UPDATE jobs SET status=$2 WHERE id=$1", [
      id,
      skipped ? "skipped" : "done",
    ]);
  });
}

export function queues(
  db: Database,
  url: string,
  name = "worksphere",
  execute = processJob,
) {
  const parsed = new URL(url);
  if (!["redis:", "rediss:"].includes(parsed.protocol))
    throw Error("Invalid Redis URL");
  const connection = {
    host: parsed.hostname,
    port: Number(parsed.port || 6379),
    password: decodeURIComponent(parsed.password) || undefined,
    username: decodeURIComponent(parsed.username) || undefined,
    db: Number(parsed.pathname.slice(1) || 0),
    ...(parsed.protocol === "rediss:" ? { tls: {} } : {}),
  };
  const queue = new Queue(name, {
    connection: { ...connection, maxRetriesPerRequest: 1 },
  });
  async function dead(job: Job) {
    await db.query(
      "UPDATE jobs SET status='dead' WHERE id=$1 AND generation=$2 AND status='pending'",
      [job.data.id, job.data.generation],
    );
  }
  const worker = new Worker(
    name,
    async (job) => {
      try {
        await execute(db, job.data);
      } catch {
        throw Error("Job execution failed");
      }
    },
    { connection, concurrency: 4 },
  );
  worker.on("failed", (job) => {
    if (job && job.attemptsMade >= 3)
      void dead(job).catch(() =>
        console.warn("Deferred dead-letter reconciliation"),
      );
  });
  const warn = () => console.warn("Queue connection error");
  queue.on("error", warn);
  worker.on("error", warn);
  async function dispatch(tenant?: string) {
    const { rows } = await db.query(
      "SELECT id,generation,kind FROM jobs WHERE status='pending' AND next_dispatch<=now() AND ($1::uuid IS NULL OR tenant=$1) ORDER BY next_dispatch LIMIT 100",
      [tenant ?? null],
    );
    for (const { id, generation, kind } of rows) {
      const jobId = id + "-" + generation;
      const job = await queue.getJob(jobId);
      if (!job)
        await queue.add(
          kind,
          { id, generation },
          {
            jobId,
            attempts: 3,
            backoff: { type: "exponential", delay: 500 },
            removeOnComplete: true,
          },
        );
      else if (await job.isFailed()) await dead(job);
      await db.query(
        "UPDATE jobs SET next_dispatch=now()+interval '30 seconds' WHERE id=$1 AND generation=$2 AND status='pending'",
        [id, generation],
      );
    }
  }
  return {
    queue,
    worker,
    dispatch,
    async close() {
      await worker.close();
      await queue.close();
    },
  };
}
