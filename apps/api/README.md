# Phase 2 — Core API

First complete the [Phase 3 database setup](PHASE3.md). Use Node 24+ and npm from the repository root. Run `npm ci` and then in PowerShell use a fresh local credential for the server. Keep this terminal open.

```powershell
$env:API_TOKEN = node -p "require('node:crypto').randomBytes(32).toString('hex')"

$job = Start-Job -WorkingDirectory $PWD.Path -ArgumentList $env:API_TOKEN -ScriptBlock { param($token) $env:API_TOKEN=$token; npm.cmd run dev:api }
```

In the same PowerShell 7 terminal, wait for startup and check with `Receive-Job $job -Keep`. Use synthetic data. Stop with `Stop-Job $job`.

```powershell
$headers = @{Authorization="Bearer $env:API_TOKEN"}

$base = "http://127.0.0.1:4000/api/v1"
function Add-WorkspaceRecord($resource, $fields) {
  (Invoke-RestMethod "$base/$resource" -Headers $headers -Method Post -ContentType application/json -Body ($fields | ConvertTo-Json)).data
}
# Only on first run for this organization
Add-WorkspaceRecord organizations @{name="Northstar"}
$project = Add-WorkspaceRecord projects @{name="Website"}
Add-WorkspaceRecord tasks @{title="Review copy";projectId=$project.id}
Invoke-RestMethod "$base/activity" -Headers $headers
```

## HTTP contract

Public GET /health and /ready. Use Bearer authentication under /api/v1. Collections accept GET and POST. GET, PATCH and DELETE use /collection/{id}. Include the current numeric version in PATCH and DELETE JSON. Parent links are immutable. Organization deletion is disabled. GET /activity is read-only.

| Collection | Create fields |
|---|---|
| organizations, teams | name |
| invitations | email, role (member, manager or auditor) |
| projects | name, optional teamId |
| milestones | name, projectId, due (YYYY-MM-DD) |
| tasks | title, projectId, optional milestoneId and done |
| comments | taskId, body |

Use limit (1–100), offset, projectId for tasks or milestones, and taskId for comments. Newest records appear first. Responses wrap results in data. Errors contain error and requestId. Every response includes X-Request-ID. Invalid input returns 400, missing credentials 401, unknown or inaccessible records 404 and stale versions or linked deletions 409.

Routes bind middleware and controllers to a tenant-scoped service. Zod checks input. PostgreSQL stores records and metadata. A write lock covers version checks, mutation and activity insertion. Activity captures the operation and version, without full snapshots.

## Project summaries

Set AI_BASE_URL (OpenAI-compatible base including /v1), AI_MODEL and optionally AI_KEY on the server before starting. Only use an approved provider with synthetic data. POST /api/v1/ai/project-summary with a projectId sends the latest 20 task titles and completion flags to the provider. The response includes a generated summary, source IDs and prompt version status-v1. Verify generated claims against the tasks. The prompt and provider adapter live in src/ai.ts.

The output budget is 200 tokens. Requests time out after five seconds per attempt with at most three attempts and 100/200 ms retry delays. Invalid output or provider failure returns 502. Missing configuration returns 503 without disabling CRUD. The ai_requests records store request ID, timestamp, model, prompt version, duration, attempts and outcome. No prompt text or answers are logged.

## Scope and verification

Local development only. One server token maps to one organization (optional ORG_ID UUID). The token grants full workspace access. See Phase 3 for retrieval permissions. User authentication and role permissions belong to Phase 4. Invitations are records only. The Phase 1 demo still uses its own sessions and data.

Local run on Node 26.15.0, 2026-12-16

```text
npm run build       api tsc and web next build passed
npm run typecheck   both workspaces passed
npm test            api 6 passed (6), web 6 passed (6)
```

Run npm test -w api to repeat the Supertest suite. It covers linked writes, conflicts, activity, filtering, tenant isolation, validation, disabled AI, retry limits, invalid output and an HTTP provider fixture. Live model quality has not been evaluated.


