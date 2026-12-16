# Phase 8 — Integrations and controlled tools

Run npm ci from the root. Follow the [API setup](README.md). Startup applies migrations 005 and 006. Use synthetic accounts and sandbox services. All paths below start at /api/v1. Credentials go in the ignored apps/api/.env. Unconfigured providers return 503 on use. The application has no paid plans, so this phase does not introduce a payment provider.

## Verify local credentials

Run `npm run verify:integrations -w api` from the root. This checks Gmail SMTP login over TLS with GMAIL_SMTP (email address) and GMAIL_APP_PASSWORD, then calls HeadBucket using S3_BUCKET, AWS_REGION and the AWS SDK credential chain. It sends no mail and writes no objects. The check uses the same Gmail transport as delivery.

## Invitation delivery

Set GMAIL_SMTP to the sender address and GMAIL_APP_PASSWORD to its app password in the ignored API environment. Restart Express. WorkSphere uses Gmail SMTP over TLS on port 465. Missing credentials disable delivery.

1. The organization owner creates an invitation through POST /invitations. Creation alone sends nothing.
2. To request delivery explicitly, POST /invitations/{id}/email with the current integer version and confirm set to true. The recipient comes from the stored invitation. The fixed message does not grant membership.
3. GET /invitations/{id}/email reports the latest attempted version and transport. Accepted means Gmail accepted submission. It does not prove inbox delivery.

PostgreSQL reserves the tenant, invitation and version before SMTP submission. Repeated requests for an accepted version return success without resending. An interrupted or rejected attempt remains unconfirmed. Check Gmail Sent before deliberately issuing a new version. This conservative approach prevents automatic duplicate sends after ambiguous errors. Successful acceptance is audited.

Legacy Resend delivery events remain supported for previous Resend invitations via POST /webhooks/resend and RESEND_WEBHOOK_SECRET. Gmail does not emit these webhooks. The test suite verifies signed webhook replay protection separately.

## Private task attachments

Set S3_BUCKET and AWS_REGION. Use the AWS SDK credential chain with access limited to get, put and delete objects in a dedicated private bucket. Set S3_ENDPOINT only for a compatible HTTPS endpoint or a local HTTP fixture on 127.0.0.1. Keep public access blocked.

Use /tasks/{taskId}/attachments/{attachmentId} with UUIDs. Owners and managers PUT a nonempty application/octet-stream body of up to 1 MiB. Generate one attachment UUID per file and reuse it for retries. All authenticated workspace members can GET a verified binary download. Owners and managers DELETE to remove or cancel an upload. Retain the attachment ID from the client. There is no file browser or virus scanning yet.

The API assigns opaque tenant-prefixed keys. A SHA-256 digest prevents changing bytes on retry and checks downloads. Pending uploads are hidden until storage confirms success. Repeat PUT with the same ID and bytes after an interruption, or DELETE to clear the reservation before deleting the task. Provider calls use a six-second budget and up to three SDK attempts. Storage and PostgreSQL cannot commit atomically. Retry a failed deletion if the object disappeared before the metadata committed. Slow provider calls hold database locks.

## MCP-compatible adapter

POST /ai/mcp accepts authenticated JSON-RPC requests for initialize, notifications/initialized, ping, tools/list and tools/call. This is a stateless tool adapter with JSON responses. It uses existing bearer authentication and does not implement standalone MCP OAuth or streaming. DISABLE_AI=true or DISABLE_SEARCH=true disables the adapter. It shares the AI rate limit. The model never receives provider credentials, arbitrary network access or an approval tool.

| Tool | Permission and inputs | Result and recovery |
|---|---|---|
| search_open_tasks | Workspace member, projectId and text | Up to ten authorized open task matches with IDs, versions, relevance and overdue flags. Raw titles stay private. |
| draft_followup | Owner or manager, projectId, text, requestId and intent set to draft | Actor-bound run ID and state. Repeat the same requestId to resume. Use the Phase 7 cancellation or human approval route. |

Input and output schemas are generated from Zod in src/tools.ts. Database statements have a two-second timeout. Unknown methods return -32601, invalid tool contracts -32602 and execution failures a sanitized isError result. HTTP 401, 403, 429 and 503 cover authentication, permissions, throttling and disabled tools. Drafts persist actor, project and request ID. The [Phase 7 workflow](PHASE7.md) records approval and guards execution against duplicates and stale versions.

After the [login walkthrough](README.md), before logout, run this PowerShell example with an open task containing Review. No external credentials are needed.

```powershell
$rpc = @{jsonrpc="2.0";id=1;method="tools/list"}
Invoke-RestMethod "$base/ai/mcp" -Method Post -Headers $headers -ContentType application/json -Body ($rpc | ConvertTo-Json)
$rpc.method = "tools/call"
$rpc.params = @{name="search_open_tasks";arguments=@{projectId=$project.id;text="Review"}}
Invoke-RestMethod "$base/ai/mcp" -Method Post -Headers $headers -ContentType application/json -Body ($rpc | ConvertTo-Json -Depth 6)
$rpc.params.name = "draft_followup"
$rpc.params.arguments.intent = "draft"
$rpc.params.arguments.requestId = "$(New-Guid)"
$draft = Invoke-RestMethod "$base/ai/mcp" -Method Post -Headers $headers -ContentType application/json -Body ($rpc | ConvertTo-Json -Depth 6)
$draft.result.structuredContent
```

## Verification on 2026-12-16

Repeat provider tests without credentials using npm test -w api from the root. For the full stack use the [Phase 7 integration runner](PHASE7.md). The tests inject loopback HTTP fixtures for Resend and S3. They exercise real AWS request signing and Svix verification. No live provider accounts, external sends or cloud uploads were used.

```text
PostgreSQL 19 / Redis / Uvicorn / Express     28 passed (28), 20.26s
Python pytest                                18 passed in 1.72s
Web tests                                     6 passed (6)
API build and workspace type checks           passed
Development migration ledger                  1, 2, 3, 4, 5 after two runs
```

Coverage includes retries after provider errors, concurrent sends, stale and modified webhook signatures, duplicate receipts, cross-tenant reads, failed upload recovery, integrity failures, unauthorized tools, rejected extra arguments, draft replay and cancellation.

## Live checks after the Gmail switch

On 2026-12-16 the shared Gmail SMTP transport authenticated over TLS without sending an external message. A loopback SMTP fixture verified submission, duplicate suppression and handling of a lost acknowledgment. Migration 006 was applied to the development and test databases.

The opt-in live S3 test passed against the private Mumbai bucket. It uses an isolated local database with a synthetic account, submits 1 KiB of random bytes through the authenticated attachment route, checks SHA-256 and downloaded bytes, and deletes only the test attachment. It verifies both the API and S3 HeadObject return 404 afterward. Versioned buckets are excluded to avoid retaining object versions. The test requires the normal object permissions plus GetBucketVersioning and enough bucket access to distinguish missing objects.

To repeat from the repository root with the configured AWS credentials, run in PowerShell

```powershell
Push-Location apps/api
$env:LIVE_S3 = "true"
try { node --env-file=.env ../../node_modules/vitest/vitest.mjs run -t "live S3 attachment lifecycle" }
finally { Remove-Item Env:LIVE_S3; Pop-Location }
```

The default suite skips the live test. The read-only verify:integrations command remains available.
