# Phase 11 — CI/CD pipeline and AI quality gates

GitHub Actions workflows automate quality checks, security screening, deterministic AI evaluations, container builds, registry publishing, staged deploys, approval-gated production releases, and rollbacks.

## Workflows

| Workflow | Trigger | Purpose |
|---|---|---|
| [.github/workflows/ci.yml](../.github/workflows/ci.yml) | Pull requests to `main`, pushes to `main`, `feature/**`, `ai/**` | Node lint/typecheck/tests/build, Python `pip check` + `pytest`, deterministic AI evaluation gate (`npm run eval:prompts`), dependency & `.env` checks, Compose config validation, and multi-target Docker builds (`api`, `web`, `analytics`). |
| [.github/workflows/release.yml](../.github/workflows/release.yml) | Pushes to `main` or manual dispatch | Re-runs AI eval gate, publishes SHA-tagged images to GHCR, deploys to `staging`, then triggers approval-gated `production`. |
| [.github/workflows/rollback.yml](../.github/workflows/rollback.yml) | Manual dispatch only | Validates a prior `sha-<hex>` tag and triggers rollback for `staging` or `production`, with optional `disable_ai=true` containment. |
| [.github/workflows/live-ai-smoke.yml](../.github/workflows/live-ai-smoke.yml) | Manual dispatch only | Separately gated connectivity check against a live OpenAI-compatible provider inside the `ai-smoke` environment. Never runs on PRs or blocks deterministic CI. |

## AI Quality Gate Thresholds

- `npm run eval:prompts` must pass **100%** (currently **26/26** checks covering prompt/tool/state drift, redaction, strict summary output validation, and local overdue-first ranking).
- The evaluation output is written to the GitHub Actions job summary and uploaded as the `ai-eval-report` artifact (14-day retention).
- Release publishing (`release.yml`) depends on `verify-ai-gate`, so regressions in prompt contracts, redaction, or tool allowlists block image publishing and deployment.

## Required GitHub Repository Setup

Configure these under **Settings → Environments** (they live outside git):

1. `staging` — optional `STAGING_DEPLOY_WEBHOOK` secret.
2. `production` — enable **Required reviewers** (approval gate) and optional `PRODUCTION_DEPLOY_WEBHOOK` secret.
3. `ai-smoke` — optional `AI_BASE_URL`, `AI_MODEL`, and `AI_KEY` secrets for manual smoke checks.

When deploy webhook secrets are unset, `release.yml` and `rollback.yml` log the action and exit cleanly instead of failing on unconfigured infrastructure.

Under **Settings → Branches → Branch protection rules** for `main`, require these CI status checks before merging:
- `Node lint, typecheck, tests & build`
- `Python analytics & processing tests`
- `AI artifact drift & prompt eval gate`
- `Dependency & secret safety checks`
- `Validate Compose & build images`
