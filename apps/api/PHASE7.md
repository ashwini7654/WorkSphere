# Phase 7 — Live events, jobs and follow-ups

## Run locally

From the root use npm ci and follow the [API setup](README.md). Start a dedicated Redis instance with no key eviction. Set REDIS_URL in apps/api/.env (for example redis://127.0.0.1:6379 on an isolated machine). Use rediss with credentials outside loopback. Do not share a queue between databases. Start the two processes in separate terminals.

```powershell
npm run dev:api
npm run worker -w api
```

The API and worker both apply migration 004 under the migration lock. Express can accept writes and stream events while the worker or Redis is down. The API does not start Redis. Keep the API and worker on the same PostgreSQL database and use the same DISABLE_AI setting. Use Ctrl+C for graceful worker shutdown.

### Demonstration

Use the [login walkthrough](README.md) up to creation of the Website project. With its owner session create a task assigned to the owner.

```powershell
$task = Invoke-WorkspacePost tasks @{title="Review homepage";projectId=$project.id;assigneeId=$account.user} $headers
Invoke-RestMethod "$base/notifications" -Headers $headers
Invoke-RestMethod "$base/project-counts" -Headers $headers
```

The worker runs asynchronously. Allow a few seconds for inbox and counts. GET /api/v1/events is an authenticated server-sent event stream. Use a bearer-capable streaming client. In PowerShell 7 the following reads the first event then disconnects.

```powershell
$client = [System.Net.Http.HttpClient]::new()
$client.DefaultRequestHeaders.Add("Authorization",$headers.Authorization)
$client.DefaultRequestHeaders.Add("Last-Event-ID","0")
try {
  $stream = $client.GetStreamAsync("$base/events").GetAwaiter().GetResult()
  $reader = [System.IO.StreamReader]::new($stream)
  1..3 | ForEach-Object { $reader.ReadLine() }
} finally { $client.Dispose() }
```

Events contain task or project IDs, operation, project and version. Refetch authorized records on change. Reconnect with the last processed numeric ID and a current access token. Missing cursor replays all retained events for the organization. Client deduplication uses event ID. The server checks session generation, expiry and membership each poll. It reads up to 100 events at a time with a one-second idle interval. PostgreSQL advisory locks order cursor allocation per tenant. Polling cost scales with connected clients. The Phase 1 browser demo is still isolated.

### Follow-up agent

This is a deterministic retrieval workflow using the existing token-hash-v1 search and a typed PostgreSQL state machine. It needs no external model or prompt. Owners and managers can request an in-app reminder to an assignee.

```powershell
$inputData = @{requestId="$(New-Guid)";projectId=$project.id;text="homepage"}
$run = Invoke-WorkspacePost ai/followups $inputData $headers
$path = "ai/followups/$($run.id)"
Invoke-WorkspacePost $path @{action="plan"} $headers
Invoke-RestMethod "$base/$path" -Headers $headers
```

Review task, version and recipient before proceeding. Submit exactly one of these actions. Use cancel if the suggestion is incorrect.

```powershell
Invoke-WorkspacePost $path @{action="approve"} $headers
# Alternative before approval
# Invoke-WorkspacePost $path @{action="cancel"} $headers
```

Read the same run to check delivery. The database checkpoints each transition and binds it to the initiating tenant and user. The request UUID is an idempotency key. Treat query text as stored data and avoid sensitive input.

1. Planned runs search only current authorized open tasks in the project. The planner inspects up to ten matches, preferring overdue work with an active assignee. No usable evidence leads to escalation for manual review.
2. Approval records the proposed task, recipient and version. Only the initiating authorized user can confirm. Stale or expired plans fail. The approval window is 15 minutes. An unapproved plan may be cancelled.
3. Approval and queue insertion commit together under a row lock. The worker rechecks assignment, version, membership, role and document visibility. Delivery ends as done, skipped or dead. Repeating approval returns the existing state. No tool can send external messages or change task status. Set DISABLE_AI=true to disable this workflow while leaving standard jobs available.

## Reliability and recovery

Task/project writes create work_events and two pending jobs in the same transaction. Notifications go to active workspace members at processing time. Analytics recomputes current totals under a project lock. The worker scans due milestones every minute and schedules one reminder per task and due date for assigned open work. Dates use UTC. A changed assignment or deadline can cause an already scheduled reminder to be skipped. Notifications and counts return the latest 100 records.

The dispatcher scans 100 pending jobs per second. Redis receives job IDs and generations. PostgreSQL remains authoritative. An unfinished job becomes eligible for reconciliation after 30 seconds. BullMQ retries three total attempts with exponential backoff starting at 500 ms. PostgreSQL row locks and unique inbox keys prevent duplicate effects even after a lost acknowledgment. Failed Redis entries are retained. A worker restart can reconcile exhausted attempts into the database dead-letter list. Events, failed entries and job history have no automatic retention cleanup yet.

Owners or managers can inspect GET /api/v1/jobs/dead. After correcting the failure, POST /api/v1/jobs/{id}/retry advances the generation once. An old worker cannot replay the new generation. Check notifications, counts or run delivery after retry.

## Test evidence — 2026-12-16

Use a dedicated test Redis and the [PostgreSQL test database](PHASE3.md). The integration runner starts a temporary FastAPI listener and uses a random BullMQ queue name. The test uses synthetic records and intentionally fails jobs.

```powershell
Set-Location apps/analytics
$env:NATIVE_PG = "true"
$env:TEST_REDIS_URL = "redis://127.0.0.1:6379"
try { .venv/Scripts/python.exe integration.py }
finally { Remove-Item Env:NATIVE_PG, Env:TEST_REDIS_URL }
```

Verified on PostgreSQL 19 with a temporary password-protected Redis for Windows 8.12.2 build on loopback. The integration suite checks event replay, authorization, checkpoint resume, concurrent approvals, escalation, duplicate reminders, stale delivery, a lost acknowledgment, exhausted attempts, worker restart and manual recovery.

```text
Express + PostgreSQL + Uvicorn + Redis   23 passed (23), 16.21s
Python pytest                             18 passed in 1.73s
Web tests                                  6 passed (6)
API build and workspace type checks        passed
Development migration ledger               1, 2, 3, 4 after two runs
```
