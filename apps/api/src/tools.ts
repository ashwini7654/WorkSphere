import type { RequestHandler } from "express";
import { z } from "zod";
import type { Repository } from "./repository.js";
import { plan, draft } from "./followups.js";
import { search } from "./search.js";
import { Fault } from "./validation.js";

const rpc = z.object({
  jsonrpc: z.literal("2.0"),
  method: z.string(),
  id: z.union([z.string(), z.number().int()]).optional(),
  params: z.unknown().optional(),
});
const find = plan.omit({ requestId: true });
const match = z.object({
  task_id: z.uuid(),
  source_version: z.number().int().positive(),
  score: z.number().positive().max(1.001),
  overdue: z.boolean(),
});
const results = z.strictObject({ matches: z.array(match).max(10) });
const run = z.strictObject({
  id: z.uuid(),
  state: z.enum([
    "planned",
    "approval",
    "queued",
    "escalated",
    "cancelled",
    "failed",
  ]),
});
const intent = plan.extend({ intent: z.literal("draft") });
const definitions = [
  {
    name: "search_open_tasks",
    description:
      "Search authorized open project tasks by text. Returns evidence IDs and relevance without title content.",
    inputSchema: z.toJSONSchema(find),
    outputSchema: z.toJSONSchema(results),
    annotations: { readOnlyHint: true },
    _meta: { scope: "tasks:read", statementTimeoutMs: 2000 },
  },
  {
    name: "draft_followup",
    description:
      "Create a cancellable draft on explicit request. Planning and human approval occur outside this tool. Reuse requestId on retry.",
    inputSchema: z.toJSONSchema(intent),
    outputSchema: z.toJSONSchema(run),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
    _meta: { scope: "followups:draft", statementTimeoutMs: 2000 },
  },
];
export function tools(repo: Repository): RequestHandler {
  return async (req, res) => {
    const { tenant, user, role } = res.locals;
    if (!repo.enabled) throw new Fault(503, "Tools disabled");
    const canWrite = role === "owner" || role === "manager";
    const parsed = rpc.safeParse(req.body);
    const id = parsed.data?.id ?? null;
    const error = (code: number, message: string) =>
      res.json({ jsonrpc: "2.0", id, error: { code, message } });
    const respond = (result: object) =>
      res.json({ jsonrpc: "2.0", id, result });
    if (!parsed.success) return error(-32600, "Invalid request");
    const { method, params } = parsed.data;
    if (method === "notifications/initialized" && id === null)
      return res.sendStatus(202);
    if (id === null) return error(-32600, "Missing request ID");
    if (method === "initialize")
      return respond({
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "worksphere", version: "1.0.0" },
      });
    if (method === "ping") return respond({});
    if (method === "tools/list")
      return respond({
        tools: definitions.filter(
          (t) => canWrite || t.annotations.readOnlyHint,
        ),
      });
    if (method !== "tools/call") return error(-32601, "Method unavailable");
    const call = z
      .object({
        name: z.enum(["search_open_tasks", "draft_followup"]),
        arguments: z.unknown(),
      })
      .safeParse(params);
    if (!call.success) return error(-32602, "Unknown tool or parameters");
    const writing = call.data.name === "draft_followup";
    if (writing && !canWrite) throw new Fault(403, "Insufficient permissions");
    const args = call.data.arguments;
    try {
      const data = await repo.db.transaction(async (tx) => {
        await tx.query("SET LOCAL statement_timeout='2s'");
        if (writing) {
          const input = intent.parse(args);
          return run.parse(await draft(tx, tenant, user, input));
        }
        const input = find.parse(args);
        const matches = await search(
          tx,
          tenant,
          user,
          input.text,
          input.projectId,
          true,
        );
        return results.parse({ matches });
      });
      return respond({
        content: [{ type: "text", text: JSON.stringify(data) }],
        structuredContent: data,
      });
    } catch (e) {
      if (e instanceof z.ZodError)
        return error(-32602, "Invalid tool contract");
      return respond({
        isError: true,
        content: [
          { type: "text", text: "Tool unavailable or request conflict" },
        ],
      });
    }
  };
}
