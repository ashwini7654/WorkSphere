# Phase 14 — Production deployment and AI observability

This runbook covers deploying WorkSphere behind HTTPS with restricted internal networks, backups, restore verification, feature flags, and AI observability thresholds.

> **Status note:** This repository provides the production deployment configs, scripts, and alert rules ready for a cloud VM or managed container host. No live public domain/HTTPS environment is currently provisioned from this workspace.

## Reverse Proxy, Domain & TLS

- Use [infra/prod/Caddyfile](../infra/prod/Caddyfile) in front of `web:3000` and `api:4000` (set `WORKSPHERE_DOMAIN` to your DNS domain).
- Caddy terminates TLS automatically, applies HSTS / `nosniff` / `DENY` framing headers, disables buffering for `/api/v1/events` SSE, and strips `Authorization`/`Cookie` headers from access logs.
- Keep `postgres`, `redis`, and `analytics` strictly on internal Docker networks (`data`, `queue`, `services`). Never publish ports `5432`, `6379`, or `8100` to the host or public internet.

## Secrets & Environment

- Generate production secrets using `node infra/configure.mjs production` or inject them via a secrets manager (never commit `.env.production`).
- Rotate `JWT_SECRET`, `ANALYTICS_SECRET`, and `DB_PASSWORD` independently.
- Keep `WORKSPHERE_DEMO=false` in production.

## Backups & Restore Verification

1. **Create a backup:**
   ```bash
   DATABASE_URL="postgresql://workspace:<pass>@<host>:5432/worksphere" \
     BACKUP_DIR=/var/backups/worksphere \
     ./infra/prod/backup.sh
   ```
   Produces a `pg_dump` custom-format archive (`chmod 600`), SHA-256 checksum, and prunes backups older than 14 days.

2. **Verify restore on a disposable DB:**
   ```bash
   ADMIN_DB_URL="postgresql://postgres:<admin-pass>@<host>:5432/postgres" \
     ./infra/prod/restore-verify.sh /var/backups/worksphere/worksphere-<stamp>.dump
   ```
   Verifies checksum, restores inside a single transaction, checks table count, and drops the temporary verification database on exit.

## AI Observability, Budgets & Feature Flags

Alert thresholds are defined in [infra/prod/alerts.yml](../infra/prod/alerts.yml). All telemetry is metadata-only — **no prompt text, task titles, or secrets are logged**.

| Signal | Source | Threshold / Budget | Containment Action |
|---|---|---|---|
| Summary p95 latency | `ai_requests.duration_ms` | > 4.5s (5s timeout/attempt) | Inspect provider latency; fallback to `AI_PROVIDER=mock` or `DISABLE_AI=true` |
| AI failure rate | `ai_requests.outcome` | > 15% over 5m | Set `DISABLE_AI=true`; core CRUD/jobs stay online |
| Ranker fallback rate | FastAPI `mode="fallback"` | > 25% over 15m | Unset `RANKER_URL` to stay on deterministic local ranking |
| Hourly token budget | FastAPI/API `usage.total_tokens` | > 100,000 tokens/hr | Pause AI or tighten rate limits |
| Dead-letter queue depth | `GET /api/v1/jobs/dead` | > 5 failed jobs | Inspect cause, fix dependency, replay via `POST /api/v1/jobs/{id}/retry` |

### Feature Flags & Rollback

- `DISABLE_AI=true`: immediately disables AI endpoints, recommendations, and follow-up delivery without affecting core tasks, analytics, or notifications.
- `DISABLE_SEARCH=true`: pauses indexing and retrieval independently.
- `AI_PROVIDER=off | mock | compatible`: switches provider mode without code changes.
- Use [.github/workflows/rollback.yml](../.github/workflows/rollback.yml) to roll back `staging` or `production` to a prior `sha-<hex>` image tag.
