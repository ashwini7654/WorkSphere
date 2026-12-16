import { createHash } from "node:crypto";
import type { Query } from "./database.js";
const model = process.env.EMBEDDING_MODEL ?? "token-hash-v1";
export const retrievalEnabled =
  process.env.DISABLE_SEARCH !== "true" &&
  model === "token-hash-v1" &&
  (process.env.VECTOR_STORE ?? "postgres-array") === "postgres-array";
function embed(text: string) {
  const v = Array(256).fill(0);
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [text])
    v[createHash("sha256").update(word).digest()[0]]++;
  const length = Math.hypot(...v);
  return v.map((n) => n / length);
}
export async function indexTask(
  db: Query,
  t: string,
  id: string,
  title: string,
  version: number,
) {
  await db.query(
    `INSERT INTO documents(tenant,task_id,source_version,scope,expires_at)
 VALUES($1,$2,$3,'management',now()+interval '90 days')
 ON CONFLICT(tenant,task_id) DO UPDATE SET source_version=excluded.source_version`,
    [t, id, version],
  );
  await db.query("DELETE FROM chunks WHERE tenant=$1 AND task_id=$2", [t, id]);
  let ordinal = 0;
  for (const content of title.match(/(?:.{1,64}(?:\s|$)|.{1,64})/gsu) ?? []) {
    await db.query("INSERT INTO chunks VALUES($1,$2,$3,$4,$5,$6)", [
      t,
      id,
      ordinal++,
      content,
      model,
      embed(content),
    ]);
  }
}
const policy = `
 JOIN memberships m ON m.tenant=d.tenant AND m.user_id=$2
 WHERE d.tenant=$1 AND m.revoked_at IS NULL
 AND (d.scope='workspace' OR m.role IN ('owner','manager'))
 AND d.revoked_at IS NULL AND d.expires_at>now() AND d.source_version=s.version`;
export async function summaryTasks(
  db: Query,
  t: string,
  user: string,
  project: string,
) {
  return (
    await db.query(
      `SELECT s.id,s.title,s.done,s.version FROM documents d JOIN tasks s ON s.tenant=d.tenant AND s.id=d.task_id
 ${policy} AND s."projectId"=$3 ORDER BY s.seq DESC LIMIT 20`,
      [t, user, project],
    )
  ).rows;
}
export async function search(
  db: Query,
  t: string,
  user: string,
  text: string,
  project: string,
  openOnly = false,
) {
  return (
    await db.query(
      `SELECT c.task_id,c.ordinal,c.content,d.source_version,
 similarity.score, coalesce(milestone.due < (now() AT TIME ZONE 'UTC')::date,false) AS overdue
 FROM chunks c JOIN documents d USING(tenant,task_id)
 JOIN tasks s ON s.tenant=c.tenant AND s.id=c.task_id
 LEFT JOIN milestones milestone ON milestone.tenant=s.tenant AND milestone.id=s."milestoneId"

 CROSS JOIN LATERAL (SELECT sum(a*b) AS score FROM unnest(c.embedding,$3::real[]) AS pair(a,b)) similarity
 ${policy} AND s."projectId"=$4 AND c.model=$5 AND similarity.score>0 AND (NOT $6::boolean OR NOT s.done)
 ORDER BY score DESC,c.task_id,c.ordinal LIMIT 10`,
      [t, user, embed(text), project, model, openOnly],
    )
  ).rows;
}
