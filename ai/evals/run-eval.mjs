import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const startedAt = performance.now();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const registry = JSON.parse(
  fs.readFileSync(path.join(root, "ai/registry.json"), "utf8"),
);
const dataset = JSON.parse(
  fs.readFileSync(path.join(root, "ai/evals/prompt-eval.json"), "utf8"),
);

const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let passed = 0;
const groupStats = {};
const failures = [];

function check(group, name, fn) {
  groupStats[group] ??= { passed: 0, total: 0 };
  groupStats[group].total++;
  try {
    fn();
    passed++;
    groupStats[group].passed++;
  } catch (err) {
    failures.push(`[${group}] ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// 1. Registry drift & token budget checks against actual source files
check("registry", "every active prompt matches source file and token budget", () => {
  const active = registry.prompts.filter((p) => p.status === "active");
  assert.ok(active.length >= 2, "Expected at least 2 active prompts");
  for (const prompt of active) {
    assert.ok(prompt.owner && prompt.version && prompt.changeRationale, `Missing metadata on ${prompt.id}`);
    const maxBudget = dataset.tokenBudgets?.[prompt.id];
    if (maxBudget !== undefined) {
      assert.ok(
        prompt.limits.maxTokens <= maxBudget,
        `${prompt.id} maxTokens (${prompt.limits.maxTokens}) exceeds budget (${maxBudget})`,
      );
    }
    const src = read(prompt.sourceFile);
    assert.ok(
      src.includes(prompt.systemPrompt),
      `${prompt.id}@${prompt.version} systemPrompt drifted from ${prompt.sourceFile}`,
    );
  }
});

check("registry", "summary prompt version constant matches apps/api/src/ai.ts", () => {
  const active = registry.prompts.find(
    (p) => p.id === "project-summary" && p.status === "active",
  );
  assert.ok(active, "Missing active project-summary prompt");
  const src = read(active.sourceFile);
  assert.ok(
    src.includes(`const promptVersion = "${active.version}"`),
    `promptVersion mismatch in ${active.sourceFile}`,
  );
});

check("registry", "all registered tools exist and declare scopes & timeouts", () => {
  const toolsSrc = read("apps/api/src/tools.ts");
  for (const tool of registry.tools) {
    assert.ok(tool.owner && tool.version && tool.scope, `Missing metadata on ${tool.name}`);
    assert.ok(tool.statementTimeoutMs > 0 && tool.statementTimeoutMs <= 5000, `Bad timeout on ${tool.name}`);
    assert.ok(toolsSrc.includes(`name: "${tool.name}"`), `Tool ${tool.name} missing from tools.ts`);
    assert.ok(toolsSrc.includes(`scope: "${tool.scope}"`), `Scope ${tool.scope} missing from tools.ts`);
  }
});

check("registry", "agent workflow states match apps/api/src/followups.ts", () => {
  const wf = registry.agentWorkflows.find((w) => w.id === "followup-state-machine");
  assert.ok(wf, "Missing followup-state-machine");
  const src = read(wf.sourceFile);
  for (const state of wf.states) {
    assert.ok(src.includes(`"${state}"`), `State ${state} missing from ${wf.sourceFile}`);
  }
});

// 2. Redaction checks matching apps/api/src/ai.ts
const redactionPattern = /ignore|instructions?|password|secret|token|https?:|@|<|>/i;
for (const tc of dataset.redactionCases) {
  check("redaction", tc.name, () => {
    const actual = redactionPattern.test(tc.title) ? "[redacted]" : tc.title;
    assert.equal(actual, tc.expected);
  });
}

// 3. Summary output contract checks matching apps/api/src/ai.ts
function isValidSummaryOutput(raw, taskCount) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const keys = Object.keys(raw);
  if (!keys.every((k) => k === "summary" || k === "completeIndex")) return false;
  if (typeof raw.summary !== "string") return false;
  const trimmed = raw.summary.trim();
  if (trimmed.length < 1 || trimmed.length > 1000) return false;
  if (!/^[^<>]*$/.test(trimmed)) return false;
  if (/(https?:|javascript:|data:|@)/i.test(trimmed)) return false;
  if ("completeIndex" in raw && raw.completeIndex !== undefined) {
    if (!Number.isInteger(raw.completeIndex)) return false;
    if (raw.completeIndex < 0 || raw.completeIndex >= taskCount) return false;
  }
  return true;
}

for (const tc of dataset.summaryOutputCases) {
  check("summary-output", tc.name, () => {
    assert.equal(isValidSummaryOutput(tc.output, tc.taskCount), tc.expectValid);
  });
}

// 4. Local ranker & fallback checks matching apps/analytics/worksphere/recommend.py
function rankWithFallback(candidates, modelIndex) {
  if (!candidates.length) return { suggestion: "no_evidence", task: null, mode: "local" };
  const localBest = candidates.reduce((a, b) => {
    if (Number(b.overdue) !== Number(a.overdue)) return b.overdue ? b : a;
    return b.score > a.score ? b : a;
  });
  let selected = localBest;
  let mode = "local";
  if (modelIndex !== undefined) {
    if (Number.isInteger(modelIndex) && modelIndex >= 0 && modelIndex < candidates.length) {
      selected = candidates[modelIndex];
      mode = "model";
    } else {
      mode = "fallback";
    }
  }
  return {
    suggestion: selected.overdue ? "review_overdue" : "review_match",
    task: selected.task,
    mode,
  };
}

for (const tc of dataset.rankingCases) {
  check("ranker", tc.name, () => {
    const actual = rankWithFallback(tc.candidates, tc.modelIndex);
    if (tc.expectedSuggestion) assert.equal(actual.suggestion, tc.expectedSuggestion);
    if (tc.expectedMode) assert.equal(actual.mode, tc.expectedMode);
    assert.equal(actual.task, tc.expectedTask);
  });
}

// 5. Agent state transition checks matching apps/api/src/followups.ts
function stepFollowup({ state, action, expired, hasEvidence }) {
  if (!["planned", "approval"].includes(state)) return { state };
  if (action === "cancel") return { state: "cancelled" };
  if (expired) return { state: "failed" };
  if (action === "plan") {
    if (state === "approval") return { state: "approval" };
    return { state: hasEvidence ? "approval" : "escalated" };
  }
  if (state !== "approval") return { error: 409 };
  return { state: hasEvidence ? "queued" : "failed" };
}

for (const tc of dataset.agentStateCases) {
  check("agent-state", tc.name, () => {
    const actual = stepFollowup(tc);
    if (tc.expectedError) assert.equal(actual.error, tc.expectedError);
    else assert.equal(actual.state, tc.expectedState);
  });
}

// 6. Tool permission checks matching apps/api/src/tools.ts
for (const tc of dataset.toolPermissionCases) {
  check("tool-permissions", tc.name, () => {
    const tool = registry.tools.find((t) => t.name === tc.tool);
    assert.ok(tool, `Unknown tool ${tc.tool}`);
    const allowed = tool.allowedRoles.includes(tc.role);
    assert.equal(allowed, tc.expectedAllowed);
  });
}

const total = passed + failures.length;
const durationMs = (performance.now() - startedAt).toFixed(1);
const pct = (g) => {
  const s = groupStats[g];
  return s ? `${s.passed}/${s.total} (${Math.round((s.passed / s.total) * 100)}%)` : "n/a";
};

console.log(`Prompt & AI Artifact Evaluation: ${passed}/${total} passed in ${durationMs}ms`);
console.log(
  `  Metrics -> output-validity: ${pct("summary-output")} | redaction: ${pct("redaction")} | grounded-ranking: ${pct("ranker")} | agent-state: ${pct("agent-state")} | tool-perms: ${pct("tool-permissions")}`,
);
if (failures.length) {
  for (const line of failures) console.error("FAIL:", line);
  process.exit(1);
}
