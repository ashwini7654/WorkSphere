# Phase 15 — Incident response playbook and drill reports

Diagrams for system topology, database schema, and concurrent task updates live in [ARCHITECTURE.md](ARCHITECTURE.md).

## Core Incident Drills

| Scenario | Detection Signal | Containment & Recovery | Preventive Mechanism / Test |
|---|---|---|---|
| **Database latency / outage** | `/ready` returns non-200; API p95 spikes; `pg_stat_activity` locks | Check long transactions/exports, scale or restart DB, fail fast with 5xx + `X-Request-ID` | Statement timeouts (`2s` on MCP tools), read-only repeatable-read exports, `GET /ready` probe |
| **Redis outage** | Worker heartbeat (`/tmp/heartbeat`) expires >30s; queued jobs stall | Core API writes & SSE keep working (PostgreSQL is authoritative). Restore Redis (AOF enabled) and restart worker; dispatcher reconciles jobs after 30s | Verified in `apps/api/api.test.ts` + Phase 7 integration suite |
| **Duplicate jobs / retries** | Same job retried after worker restart or lost ack | Inspect `GET /api/v1/jobs/dead`; never delete dedup keys before retry | Row locks + unique inbox dedup keys + job generation checks (`POST /api/v1/jobs/{id}/retry`) |
| **External email failure** | `GET /api/v1/invitations/{id}/email` shows unconfirmed status | Do not auto-resend ambiguous SMTP failures; inspect Gmail Sent before issuing a new version | Reservation row `(tenant, invitation, version)` prevents automatic duplicate sends |
| **Stale task update (Capstone)** | `409 Conflict` returned on `PATCH`/`DELETE /tasks/{id}` | Client reloads latest task version and reapplies intended change explicitly | `FOR UPDATE` row lock + numeric `version` check + atomic `activity` insert (tested in `api.test.ts`) |
| **Cross-tenant access attempt** | `404` responses with mismatched resource IDs; repeated auth failures | Revoke compromised session/membership via `DELETE /memberships/{userId}`; audit `activity` by `X-Request-ID` | Every query scopes by DB-backed `tenant`; composite tenant FKs reject cross-tenant links |

## Controlled AI / Agentic Incident Drill Report

**Drill ID:** `AI-DRILL-01` (Simulated provider outage + unsafe proposal containment)  
**Trigger:** Upstream OpenAI-compatible summary endpoint returns `503`/timeouts or proposes an out-of-range/injected action, while FastAPI ranker encounters provider errors.

1. **Detection:**
   - Operators observe `AiProviderErrorRateHigh` (>15% failed outcomes in `ai_requests`), `RankerFallbackSpike` (>25% `mode="fallback"`), and correlate affected requests via `X-Request-ID` / `ai_requests.requestId` (without exposing raw prompt text).
2. **Impact:**
   - `POST /api/v1/ai/project-summary` returns safe `502`/`503` errors; recommendations degrade to local overdue-first ranking.
   - Core task CRUD, optimistic locking, analytics reports, SSE events, and notifications remain unaffected.
3. **Containment:**
   - Set `DISABLE_AI=true` on `api`/`worker` (or unset `RANKER_URL` on `analytics`) to halt model calls immediately.
   - Unapproved `proposals` and `followups` expire after 15 minutes or can be explicitly cancelled (`action: "cancel"`). No unapproved write executes.
4. **Root Cause & Remediation:**
   - Unsafe/malformed outputs are rejected by strict Zod/Pydantic schemas (`ai.ts`, `recommend.py`).
   - Restore service with `AI_PROVIDER=mock` or roll back to a prior approved `sha-<hex>` image via [.github/workflows/rollback.yml](../.github/workflows/rollback.yml).
5. **Verification & Preventive Tests:**
   - Confirm `/ready` returns `200`, `ai_requests` records metadata only, and `npm run eval:prompts` passes **43/43** (covering redaction, output validation, fallback ranking, state transitions, and tool permissions).
   - Add any new failure pattern to [ai/evals/prompt-eval.json](../ai/evals/prompt-eval.json) before re-enabling live providers.

> **Evidence note:** This playbook maps real mechanisms already enforced and tested in `apps/api/api.test.ts` and `apps/analytics/tests/`. Live cloud fault-injection drills (e.g., staging DB latency injection) should be recorded with timestamps/logs once deployed to a staging environment.
