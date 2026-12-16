# Phase 6 — FastAPI analytics and recommendations

Express owns authentication, PostgreSQL and tenant authorization. FastAPI is a stateless internal service. It can run both endpoints in one process or deploy each independently. Python never needs database credentials or user JWTs.

## Local walkthrough

Follow the [Python install instructions](README.md), including requirements.lock. From the repository root use npm ci. Configure apps/api/.env with ANALYTICS_URL=http://127.0.0.1:8100 and a private ANALYTICS_SECRET of at least 32 random bytes encoded as hex. The current local workspace already has both. On another machine generate a fresh value with `python -c "import secrets; print(secrets.token_hex(48))"`. Use a separate value from JWT_SECRET.

Start the internal service from the root in PowerShell. Only the service key is passed from the API configuration.

```powershell
$env:ANALYTICS_SECRET = ((Get-Content apps/api/.env | Where-Object { $_ -match '^ANALYTICS_SECRET=' }) -split '=',2)[1]
Set-Location apps/analytics
.venv/Scripts/python.exe -m uvicorn worksphere.service:app --host 127.0.0.1 --port 8100
```

Start Express with npm run dev:api in a second terminal. Follow the [API walkthrough](../api/README.md) through task creation. Before logout run

```powershell
Invoke-RestMethod http://127.0.0.1:8100/ready
Invoke-WorkspacePost analytics @{projectId=$project.id} $headers
Invoke-WorkspacePost ai/recommendations @{projectId=$project.id; text="Review"} $headers
```

The two user-facing POST routes are /api/v1/analytics and /api/v1/ai/recommendations. Owners and managers only. The latter returns a review suggestion, evidence task ID and similarity score, or no_evidence. It cannot edit records. A similarity score is not a calibrated probability. The existing web demo has no analytics view.

For separate deployments use worksphere.service:analytics_app and worksphere.service:recommendations_app as Uvicorn targets. Set RECOMMENDATIONS_URL on Express for the second service. Use private networking, HTTPS beyond loopback and the shared bearer secret. The internal OpenAPI schema is available at /openapi.json. GET /health checks liveness and GET /ready checks service key configuration. Neither probe depends on an optional model. Both POST endpoints require the service credential. Never give it to a client.

## Metric definitions

Express sends up to 5,000 tasks from one authorized project to /v1/analytics. Larger requests return 413. No titles or comments enter the snapshot. See [sample snapshot](samples/v2/snapshot.json) and [expected report](samples/v2/report.json).

- Workload counts open tasks by assignee UUID with an unassigned bucket. Owners and managers can pass assigneeId on task creation or PATCH with the current version. Use null to clear. New assignments require active, non-auditor membership in the same organization.
- Milestone deadlines apply to their tasks. Open tasks due before the UTC reporting date are overdue. Health evaluates empty, complete, at_risk if overdue, unscheduled if any open tasks lack a date, then on_track.
- Cycle time uses creation to latest completion in hours for currently completed tasks. Work-start times are unavailable. Migration 003 records completion changes in activity. Reopening excludes the task until its next completion. Earlier unknown completion dates are counted separately and excluded from timing. Delivery compares the UTC completion day with the current milestone date. Completion percentage uses all current tasks. Empty denominators yield null.

## Recommendation workflow and limits

Express uses the existing token-hash-v1 retrieval policy for current, unexpired documents, active membership and project ownership. It filters to open tasks and deduplicates the top ten matching chunks. FastAPI receives only project and task IDs, relevance scores and overdue flags at /v1/recommendations. It defaults to local ranking by lateness then relevance. Optional RANKER_URL (full OpenAI-compatible chat completions URL), RANKER_MODEL and RANKER_KEY are Python-only. Rank v1 sends just numeric and boolean features. The only accepted selection is an in-range index. Express checks returned evidence against the authorized candidates.

A transient provider failure gets one retry with 100 ms delay and a two-second deadline per attempt. Errors or invalid rankings fall back to local evidence. Set DISABLE_AI=true to turn off recommendations without affecting reporting. FastAPI permits four concurrent requests and 60 authenticated requests per minute per process. Express also limits requests per user and times out after 5.5 seconds. Uvicorn records route, latency, mode and returned token usage. Failed calls may lack token counts. Limits are process-local. Do not interpret logs as billing records.

## Verification on Windows, 2026-12-16

From apps/analytics run

```powershell
.venv/Scripts/python.exe -m pytest -q
$env:NATIVE_PG = "true"
try { .venv/Scripts/python.exe integration.py } finally { Remove-Item Env:NATIVE_PG }
```

The integration script starts a temporary loopback Uvicorn server and runs the Express suite. Use a dedicated worksphere_test PostgreSQL database per the [database guide](../api/PHASE3.md). Omit NATIVE_PG for PGlite. The integration script disables external model calls.

```text
Python 3.12.7 pytest                  18 passed in 1.74s
PostgreSQL 19 + Express + Uvicorn     19 passed (19), 12.36s
Web tests                             6 passed (6)
API TypeScript build                  passed
Workspace type checks                 passed
pip check                             No broken requirements found
```

The correctness fixture has three tasks, one overdue, one on-time completion, a 60-hour mean cycle and 33.33% completed. Tests cover empty and missing data, duplicate records, service credentials, saturation, rate limits, model timeouts, invalid indices, anonymized provider payloads, tenant isolation, assignment and reopening. The remote model adapter was tested with fixtures only.
