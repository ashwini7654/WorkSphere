## Phase 3 — PostgreSQL and retrieval

Use Node 24+ and run npm ci at the root. Create a non-superuser PostgreSQL login and two empty databases owned by that login, worksphere and worksphere_test. Copy apps/api/.env.example to apps/api/.env and replace the placeholders with URL-encoded credentials and a random token. Keep this file private. Run npm run dev:api. Startup applies migrations/001.sql once under a transaction advisory lock. The former SQLite demo file is untouched and its contents are not imported.

### Design

The handbook leaves the query layer open. The pg driver keeps composite keys, parameterized queries, row locks and savepoints visible in SQL. PGlite provides disposable PostgreSQL for default tests. The API requires a PostgreSQL connection.

Organizations own teams, invitations and projects. A user joins an organization through a membership. Creating an organization enrolls the configured USER_ID as owner. The single development bearer token maps to this user and ORG_ID until Phase 4. Ordinary CRUD retains Phase 2 workspace authority. Search and summaries additionally enforce active membership and document scope.

Tenant-qualified foreign keys protect project, milestone, task, comment and attachment relationships. A task's milestone must match its project. Attachment rows store object keys only. Unique constraints reject duplicate invitation emails within a tenant. Tenant and sequence indexes support collection ordering. Activity records preserve identifiers and versions after deletion. Writes lock rows before checking versions and commit activity atomically. On 409 reload before retrying. POST requests have no general deduplication key.

### Retrieval demonstration

Follow the [API examples](README.md) to create a project and task. Then run

```powershell
Add-WorkspaceRecord ai/search @{projectId=$project.id; text="Review"}
```

The task title is the approved source. Each edit replaces chunks of roughly 64 characters. Documents start with management scope (owner or manager) and a 90-day visibility window. Workspace scope admits active members. Revocation and expiry exclude documents without physically purging them. Task deletion cascades to chunks. Search returns up to ten positive matches with source task, ordinal, version and score. Summaries use the same document policy.

PostgreSQL 19 here lacks pgvector. The handbook permits an equivalent vector store. We store normalized 256-dimensional token-hash-v1 embeddings in real arrays and compute exact cosine similarity by dot product within PostgreSQL. This needs no external service or extension. It suits small collections but scans candidates, can have hash collisions and does not understand synonyms. Benchmark and revisit pgvector before scaling.

DISABLE_SEARCH=true disables search and indexing. A failed index update rolls back to a savepoint. Stale versions stay hidden. Edit affected titles again after recovery to rebuild missing chunks. No background backfill yet.

### Evidence from 2026-12-16

npm test passed 9 API and 6 frontend tests. Workspace type checks and API build passed. PostgreSQL 19.0 on Windows produced 15 public tables including the migration ledger after two migration calls. Native Vitest output on the dedicated test database

```text
Test Files  1 passed (1)
Tests       9 passed (9)
Duration    1.31s
```

Repeat from the root in PowerShell. Use only an isolated test database. The suite writes synthetic fixtures and temporarily changes a constraint to simulate failure.

```powershell
Push-Location apps/api
$env:NATIVE_PG = "true"
try { node --env-file=.env ../../node_modules/vitest/vitest.mjs run }
finally { Remove-Item Env:NATIVE_PG; Pop-Location }
```


