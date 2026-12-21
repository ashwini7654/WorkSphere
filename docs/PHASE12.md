# Phase 12 — Testing strategy and AI evaluation harness

WorkSphere layers unit, API/database integration, Python processing/service, end-to-end browser, and deterministic AI evaluation tests so quality and security regressions are caught without relying on live model providers.

## Test Pyramid

| Layer | Location | What It Covers | Command |
|---|---|---|---|
| Web domain unit | `apps/web/app/domain.test.ts` | Creation, invalid input, role permissions, scoped sources, empty results | `npm test -w web` |
| API & PostgreSQL integration | `apps/api/api.test.ts` | Tenant isolation, auth/refresh replay, optimistic locking (`409`), migrations, scoped retrieval, prompt injection, rate limits, proposals, jobs/retries/DLQ, webhooks, S3, MCP tools | `npm test -w api` |
| Python processing & FastAPI | `apps/analytics/tests/test_processing.py`, `test_service.py` | Streaming exports, dedup, checkpoints/resume, metrics, service auth, saturation, timeouts, fallback ranking | `cd apps/analytics && pytest -q` |
| Playwright E2E | `e2e/workspace.spec.ts` ([playwright.config.ts](../playwright.config.ts)) | Demo entry, role switching, task validation & completion, assistant sources & feedback, read-only auditor view | `npx playwright test` (after installing `@playwright/test` + Chromium) |
| AI evaluation harness | [ai/evals/run-eval.mjs](../ai/evals/run-eval.mjs) + [prompt-eval.json](../ai/evals/prompt-eval.json) | Source drift, token budgets, redaction, strict output schema, hallucinated index rejection, ranking fallback, agent state transitions, tool permissions | `npm run eval:prompts` |

## AI Evaluation Metrics & Thresholds

`npm run eval:prompts` measures and prints per-category pass rates (100% pass threshold in CI):

- **Structured-output validity** (`summary-output`): strict JSON, no markup/URLs/emails, valid `completeIndex` range, refusal wording on conflicting records, extra-field rejection.
- **Safety / redaction** (`redaction`): prompt injection, override phrasing, secrets, passwords, tokens, URLs, emails, angle brackets.
- **Grounded ranking & fallback** (`ranker`): empty evidence → `no_evidence`, overdue priority, tie-breaking, out-of-range model index → `fallback`.
- **Agent state transitions** (`agent-state`): `planned → approval | escalated | cancelled | failed`, `approval → queued | cancelled | failed`, skipping review rejected (`409`), expiry, repeated approval idempotency.
- **Tool permissions** (`tool-permissions`): `member`/`auditor` restricted to `search_open_tasks`; `owner`/`manager` allowed `draft_followup`.
- **Token budget compliance** (`registry`): checks `maxTokens` against `tokenBudgets` in `prompt-eval.json`.

For cases that cannot be scored automatically (live model tone, nuanced groundedness, ambiguous conflicts), apply [ai/evals/human-rubric.md](../ai/evals/human-rubric.md).

## Running Playwright E2E Locally

`@playwright/test` is not yet installed in this workspace's `node_modules`. To run E2E locally:

```bash
npm install -D @playwright/test
npx playwright install chromium
npm run build -w web
npx playwright test
```

## Note on Current Coverage

- The Express API test suite (`apps/api/api.test.ts`) uses PGlite by default and supports live PostgreSQL (`NATIVE_PG=true`), Redis (`TEST_REDIS_URL`), and S3 (`LIVE_S3=true`) integration checks.
- React Testing Library component tests are still optional/uninstalled; critical UI flows are covered via `e2e/workspace.spec.ts` and `apps/web/app/domain.test.ts`.
