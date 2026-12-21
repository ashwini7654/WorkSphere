import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const registry = JSON.parse(
  fs.readFileSync(path.join(root, "ai/registry.json"), "utf8"),
);
const dataset = JSON.parse(
  fs.readFileSync(path.join(root, "ai/evals/prompt-eval.json"), "utf8"),
);

const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let passed = 0;
const failures = [];

function check(group, name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push(`[${group}] ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// 1. Registry drift checks against actual source files
check("registry", "every active prompt matches source file", () => {
  const active = registry.prompts.filter((p) => p.status === "active");
  assert.ok(active.length >= 2, "Expected at least 2 active prompts");
  for (const prompt of active) {
    assert.ok(prompt.owner && prompt.version && prompt.changeRationale, `Missing metadata on ${prompt.id}`);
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

// 4. Local ranker checks matching apps/analytics/worksphere/recommend.py
function rankLocal(candidates) {
  if (!candidates.length) return { suggestion: "no_evidence", task: null };
  const best = candidates.reduce((a, b) => {
    if (Number(b.overdue) !== Number(a.overdue)) return b.overdue ? b : a;
    return b.score > a.score ? b : a;
  });
  return {
    suggestion: best.overdue ? "review_overdue" : "review_match",
    task: best.task,
  };
}

for (const tc of dataset.rankingCases) {
  check("ranker", tc.name, () => {
    const actual = rankLocal(tc.candidates);
    assert.equal(actual.suggestion, tc.expectedSuggestion);
    assert.equal(actual.task, tc.expectedTask);
  });
}

// 5. Summary report
const total = passed + failures.length;
console.log(`Prompt & AI Artifact Evaluation: ${passed}/${total} passed`);
if (failures.length) {
  for (const line of failures) console.error("FAIL:", line);
  process.exit(1);
}
