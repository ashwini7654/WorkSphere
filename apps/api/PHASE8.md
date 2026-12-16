# Phase 8 — Integrations and controlled tools

Run npm ci from the root. Follow the [API setup](README.md). Startup applies migration 005. Use synthetic accounts and sandbox services. All paths below start at /api/v1. Credentials go in the ignored apps/api/.env. Unconfigured providers return 503 on use. The application has no paid plans, so this phase does not introduce a payment provider.

## Verify local credentials

Run `npm run verify:integrations -w api` from the root. This checks Gmail SMTP login over TLS with GMAIL_SMTP (email address) and GMAIL_APP_PASSWORD, then calls HeadBucket using S3_BUCKET, AWS_REGION and the AWS SDK credential chain. It sends no mail and writes no objects. The Gmail check is independent of Resend invitation delivery.

## Invitation delivery

Set RESEND_API_KEY and MAIL_FROM (a verified sender email without a display name). Set RESEND_WEBHOOK_SECRET to the endpoint signing secret. Configure a dedicated HTTPS webhook for POST /webhooks/resend with email.delivered, email.bounced and email.failed. The API verifies [Resend webhook signatures](https://resend.com/docs/dashboard/webhooks/verify-webhooks-requests) using Svix over the original body before parsing. Subscribe only to supported events for this application.

1. The organization owner creates an invitation through POST /invitations. Creation alone sends nothing.
2. To request delivery explicitly, POST /invitations/{id}/email with the current integer version and confirm set to true. Recipient comes from the stored invitation. The provider receives a fixed plain-text notification. The message does not grant membership. Use the existing owner-managed membership flow.
3. GET /invitations/{id}/email returns the latest attempted version and provider status. Accepted means the provider returned an ID. Webhooks supply delivery outcomes.

A database row reserves each tenant, invitation and version. The same tuple is the provider idempotency key. Sends lock the reservation and invitation, with three attempts at most, three seconds per attempt and bounded backoff. An uncertain attempt can be retried with the same version within 23 hours. After that, reconcile against the provider before reissuing. A sent message cannot be recalled. The activity log records successful acceptance. Webhooks rely on signatures instead of a user JWT. Provider IDs establish ownership. The unique event ID suppresses replays. Early unmatched events return 503 for retry.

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
