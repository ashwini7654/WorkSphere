import { z } from "zod";
import type { Request, Response } from "express";
import type { Service } from "./service.js";
import { Fault } from "./validation.js";
import { search } from "./search.js";

const count = z.number().int().nonnegative();
const report = z.strictObject({
  project: z.uuid(),
  as_of: z.iso.date(),
  health: z.enum(["empty", "complete", "at_risk", "on_track", "unscheduled"]),
  total: count,
  completed: count,
  overdue: count,
  completion_pct: z.number().min(0).max(100).nullable(),
  open_workload: z.record(z.union([z.uuid(), z.literal("unassigned")]), count),
  mean_cycle_hours: z.number().nonnegative().nullable(),
  cycle_samples: count,
  on_time: count,
  late: count,
  unknown_completion_dates: count,
});
const suggestion = z.strictObject({
  project: z.uuid(),
  source: z
    .strictObject({ task: z.uuid(), score: z.number(), overdue: z.boolean() })
    .nullable(),
  suggestion: z.enum(["review_overdue", "review_match", "no_evidence"]),
  mode: z.enum(["local", "model", "fallback"]),
  tokens: count,
});

async function invoke(path: string, payload: object) {
  const key = process.env.ANALYTICS_SECRET;
  const base =
    (path === "recommendations" && process.env.RECOMMENDATIONS_URL) ||
    process.env.ANALYTICS_URL;
  if (!base || !key || key.length < 32)
    throw new Fault(503, "Analytics not configured");
  try {
    const target = new URL("/v1/" + path, base);
    if (
      target.protocol !== "https:" &&
      !(target.protocol === "http:" && target.hostname === "127.0.0.1") &&
      !(
        process.env.INTERNAL_ANALYTICS === "true" &&
        target.origin === "http://analytics:8100"
      )
    )
      throw Error();
    const response = await fetch(target, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
      },
      redirect: "error",
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5500),
    });
    if (response.status === 429) throw new Fault(429, "Analytics busy");
    if (!response.ok) throw Error();
    return await response.json();
  } catch (error) {
    if (error instanceof Fault) throw error;
    throw new Fault(503, "Analytics unavailable");
  }
}

export function insights(ai: boolean) {
  return async (s: Service, req: Request, res: Response) => {
    const input = z
      .strictObject({
        projectId: z.uuid(),
        text: ai ? z.string().trim().min(1).max(256) : z.never().optional(),
      })
      .parse(req.body);
    const project = input.projectId.toLowerCase();
    await s.require("projects", project);
    if (ai) {
      if (!s.repo.enabled) throw new Fault(503, "Search disabled");
      const matches = await search(
        s.repo.db,
        s.tenant,
        s.repo.user,
        input.text!,
        project,
        true,
      );
      const seen = new Set<string>();
      const candidates = matches
        .filter((r) => !seen.has(r.task_id) && seen.add(r.task_id))
        .map((r) => ({ task: r.task_id, score: r.score, overdue: r.overdue }));
      const parsed = suggestion.safeParse(
        await invoke("recommendations", { project, candidates }),
      );
      if (
        !parsed.success ||
        parsed.data.project !== project ||
        (parsed.data.source &&
          !candidates.some(
            (c) =>
              c.task === parsed.data.source?.task &&
              c.score === parsed.data.source?.score &&
              c.overdue === parsed.data.source?.overdue,
          ))
      )
        throw new Fault(502, "Invalid recommendation");
      res.json({ data: parsed.data });
      return;
    }
    const { rows: tasks } = await s.repo.db.query(
      `SELECT t.id,t."assigneeId" AS assignee,t.done,to_char(m.due,'YYYY-MM-DD') AS due,
 min(a.at) FILTER(WHERE a.action='created') AS created,
 CASE WHEN t.done THEN max(a.at) FILTER(WHERE a.completed) END AS finished
 FROM tasks t LEFT JOIN milestones m ON m.tenant=t.tenant AND m.id=t."milestoneId"
 LEFT JOIN activity a ON a.tenant=t.tenant AND a."recordId"=t.id AND a.kind='tasks'
 WHERE t.tenant=$1 AND t."projectId"=$2 GROUP BY t.tenant,t.id,m.due LIMIT 5001`,
      [s.tenant, project],
    );
    if (tasks.length > 5000)
      throw new Fault(413, "Use batch processing for large projects");
    const as_of = new Date().toISOString().slice(0, 10);
    const result = report.safeParse(
      await invoke("analytics", { project, as_of, tasks }),
    );
    if (
      !result.success ||
      result.data.project !== project ||
      result.data.total !== tasks.length ||
      result.data.as_of !== as_of
    )
      throw new Fault(502, "Invalid analytics result");
    res.json({ data: result.data });
  };
}
