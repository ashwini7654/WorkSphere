# WorkSphere API

Use Node 24+, npm ci from the repository root and the [database guide](PHASE3.md). Set JWT_SECRET in apps/api/.env to a private random value. Generate one locally with `node -p "require('crypto').randomBytes(48).toString('hex')"`. Keep the same value across restarts. Run npm run dev:api. Startup applies both migrations. Use HTTPS outside loopback.

## Phase 4 walkthrough

Use a second PowerShell terminal. This creates a synthetic organization and account. Store the returned tenant ID and credentials securely if you need to log in again.

```powershell
$base = "http://127.0.0.1:4000/api/v1"
function Invoke-WorkspacePost($path, $fields, $headers = @{}) {
  (Invoke-RestMethod "$base/$path" -Headers $headers -Method Post -ContentType application/json -Body ($fields | ConvertTo-Json)).data
}
$credentials = @{email="$(New-Guid)@example.org"; password="$(New-Guid)"}
$account = Invoke-WorkspacePost auth/register ($credentials + @{name="Northstar"})
$session = Invoke-WorkspacePost auth/login ($credentials + @{tenant=$account.tenant})
$headers = @{Authorization="Bearer $($session.accessToken)"}
Invoke-RestMethod "$base/auth/me" -Headers $headers
$project = Invoke-WorkspacePost projects @{name="Website"} $headers
Invoke-WorkspacePost tasks @{title="Review copy";projectId=$project.id} $headers
Invoke-WorkspacePost ai/search @{projectId=$project.id;text="Review"} $headers
$session = Invoke-WorkspacePost auth/refresh @{refreshToken=$session.refreshToken}
$headers = @{Authorization="Bearer $($session.accessToken)"}
Invoke-RestMethod "$base/auth/logout" -Method Post -Headers $headers
```

See the [access policy, AI threat model and test evidence](PHASE4.md).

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

Set AI_BASE_URL (OpenAI-compatible base including /v1), AI_MODEL and optionally AI_KEY on the server before starting. Only use an approved provider with synthetic data. POST /api/v1/ai/project-summary with a projectId sends the latest 20 authorized task titles and completion flags to the provider. The response includes a generated summary, source IDs and prompt version status-v2. Verify generated claims against the tasks. The prompt and provider adapter live in src/ai.ts.

The output budget is 200 tokens. Requests time out after five seconds per attempt with at most three attempts and 100/200 ms retry delays. Invalid output or provider failure returns 502. Missing configuration returns 503 without disabling CRUD. The ai_requests records store request ID, timestamp, model, prompt version, duration, attempts and outcome. No prompt text or answers are logged.

See [Phase 6](../analytics/PHASE6.md) for project analytics, assignment and recommendations.
