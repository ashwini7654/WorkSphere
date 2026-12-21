# Phase 10 — Git and engineering collaboration

This phase formalizes collaboration governance, review checklists, and versioned AI artifact management for WorkSphere.

## Collaboration artifacts

- [.github/CODEOWNERS](../.github/CODEOWNERS) — assigns review ownership for `apps/web`, `apps/api`, `apps/analytics`, `infra`, `ai/`, and AI runtime files.
- [.github/PULL_REQUEST_TEMPLATE.md](../.github/PULL_REQUEST_TEMPLATE.md) — checklist covering tests, security, data integrity, and AI prompt/tool changes.
- [.github/ISSUE_TEMPLATE/](../.github/ISSUE_TEMPLATE/) — structured forms for bug reports, features/assessment tasks, and prompt/tool/agent changes.
- [CONTRIBUTING.md](../CONTRIBUTING.md) — branch strategy, Conventional Commits, PR workflow, conflict resolution steps, and recommended GitHub branch protection settings.

> Branch protection rules live in the GitHub repository settings UI and cannot be enforced solely by files committed to git. Apply the checklist in `CONTRIBUTING.md` under **Settings → Branches → Branch protection rules** on `main`.

## Versioned prompts, tools, and agent workflows

[ai/registry.json](../ai/registry.json) tracks every prompt, MCP tool, and agent workflow as a versioned software artifact with owner, status (`active` or `superseded`), source file, change rationale, token/timeout/retry limits, environment variable separation (non-secret flags vs secrets), and rollback target.

| Artifact | Active version | Source | Rollback target |
|---|---|---|---|
| `project-summary` | `status-v2` | `apps/api/src/ai.ts` | `status-v1` (or `DISABLE_AI=true`) |
| `task-ranker` | `rank-v1` | `apps/analytics/worksphere/recommend.py` | `local-deterministic` |
| `search_open_tasks` | `1.0.0` | `apps/api/src/tools.ts` | disable via `DISABLE_AI` / `DISABLE_SEARCH` |
| `draft_followup` | `1.0.0` | `apps/api/src/tools.ts` | disable via `DISABLE_AI` / `DISABLE_SEARCH` |
| `followup-state-machine` | `1.0.0` | `apps/api/src/followups.ts` | disable via `DISABLE_AI=true` |

### Representative before / after example (`status-v1` → `status-v2`)

| Aspect | Before (`status-v1`) | After (`status-v2`) |
|---|---|---|
| System prompt | `"Summarize project progress in one sentence from the provided tasks."` | Explicitly treats task titles as untrusted data, rejects instructions inside titles, and scopes optional `completeIndex` to one open task. |
| Untrusted input | Raw titles sent to model | Titles matching `ignore`, `instruction(s)`, `password`, `secret`, `token`, URLs, `@`, `<`, or `>` are replaced with `[redacted]`. |
| Model output | Free text summary | Strict JSON schema rejecting extra fields, angle brackets, `https?:`, `javascript:`, `data:`, `@`, and out-of-range indices. |
| Write safety | N/A | Proposes only a version-bound completion requiring explicit human approval via `POST /api/v1/ai/approve`. |

## Reproducible local evaluation

Run from the repository root (no API keys, network access, or live model required):

```bash
npm run eval:prompts
```

[ai/evals/run-eval.mjs](../ai/evals/run-eval.mjs) checks:

1. **Source drift** — verifies active prompts, `promptVersion`, MCP tool names/scopes/timeouts, and follow-up state names match the real source files.
2. **Redaction rules** — validates prompt-injection, secret, URL, email, and markup redaction cases in [ai/evals/prompt-eval.json](../ai/evals/prompt-eval.json).
3. **Output contract** — validates strict schema rejection for markup, URLs, invalid indices, and unexpected fields.
4. **Local ranking fallback** — verifies overdue-first priority, relevance tie-breaking, and empty-evidence handling.

## Rollback procedure

If a prompt or agent change regresses in quality, latency, cost, or safety:

1. **Immediate containment (no rebuild required):** Set `DISABLE_AI=true` (or `AI_PROVIDER=off` / unset `RANKER_URL` for local fallback) and restart the affected service so core CRUD, analytics, and jobs continue unaffected.
2. **Revert the artifact version:**
   - For a prompt or tool change merged via PR, revert that PR (`git revert <merge-sha>`) on a fix branch, or restore the prior approved prompt string and `promptVersion` from `ai/registry.json`.
   - For `project-summary`, restoring `status-v1` drops security hardening, so prefer keeping `DISABLE_AI=true` until a fixed `status-v3` passes review and evals.
3. **Re-verify:** Run `npm run eval:prompts`, `npm test`, and `npm run typecheck`.
4. **Record the change:** Update `ai/registry.json` (`status: "superseded"` on the reverted version) and merge through a PR documenting root cause and regression cases added to `ai/evals/prompt-eval.json`.
