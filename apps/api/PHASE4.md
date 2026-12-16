# Phase 4 — Authentication and authorization

Follow the [API walkthrough](README.md) to demonstrate registration, login, scoped search, rotation and logout. This replaces the development API token. Phase 3 synthetic users have no password and cannot log in. Registration always creates a new tenant. No existing organization is claimed by email. The web demo remains isolated from these endpoints.

## Session lifecycle

Passwords are 12–128 characters and stored as salted scrypt hashes (N=32768, r=8, p=3). Login requires email, password and tenant UUID. A signed HS256 JWT identifies a session and generation. The server verifies signature, issuer, audience, expiry and current database membership on every protected request. Roles and tenant IDs come from PostgreSQL.

Access lasts ten minutes. The absolute session lifetime is seven days. Only a SHA-256 digest of each 256-bit refresh token is stored. Refresh once at a time and replace both tokens together. A database lock serializes rotation. Old access tokens stop working and reusing a consumed refresh token revokes the session, including after a lost response. Log in again after a replay. POST /auth/logout with an active access token revokes that session. Never log credentials or store them in browser local storage.

## Authorization

All paths below are relative to /api/v1. Registered users can share their user UUID with an organization owner. POST /memberships accepts userId and role. DELETE /memberships/{userId} revokes a non-owner membership and all its sessions in that organization. A newly added user logs in with the destination tenant ID.

| Role | Allowed operations within the current organization |
|---|---|
| Owner | Workspace administration, invitations, membership management and all project operations |
| Manager | Project, team, milestone, task and comment operations, summaries and approvals. Organization settings are read-only |
| Member | Read workspace data, update tasks and add comments |
| Auditor | Read workspace data |

Invitation data is owner-only. All members can search within document visibility rules. Membership is workspace-wide. Project-specific assignment permissions and platform-wide administration are outside this implementation. There is no cross-tenant administrator bypass. Record IDs are always resolved within the authenticated tenant.

## AI threat model

- Direct instructions and arbitrary tool names are excluded by strict request schemas. Search text is embedded locally. The only provider inputs are authorized task titles and completion flags. Email-like strings, links and common credential or instruction markers trigger whole-title redaction. This heuristic cannot detect all sensitive text. Use synthetic data only.
- Retrieved titles are untrusted. The model has no network, database or tool credentials. The status-v2 prompt and output schema allow plain summary text and one optional task index. The server rejects unexpected fields, markup and common URL schemes. Render responses as text. Generated statements still require review.
- The only proposed write is completion of an open task in the authorized source list. Review proposal.task_id, version and action against the task before sending POST /ai/approve with proposalId and confirm set to true. Only the requester with current owner or manager permissions can approve within 15 minutes. Approval, version check, task change and audit event commit atomically. Stale proposals roll back. Duplicate approvals fail. The proposals table retains requester, action, task version, approver and timestamps.
- DISABLE_AI=true disables AI endpoints. Auth registration, login and refresh share 12 requests per minute per IP. AI routes share 20 per user per minute. Limits are process-local. Multi-instance deployment needs shared counters. No email verification, recovery or MFA is included.

## Verification on 2026-12-16

Workspace type checks and API build passed. npm test passed 16 API tests and 6 web tests. The [native PostgreSQL command](PHASE3.md) produced the following on PostgreSQL 19.0.

```text
Test Files  1 passed (1)
Tests       16 passed (16)
Duration    10.07s
```

Supertest exercises replay, invalid passwords, session expiry, tampering, logout, membership revocation, tenant isolation, prompt injection, data disclosure, unsafe output, rate limits, stale proposals and duplicate approvals. AI tests use deterministic fixtures. Development database migrations 1 and 2 were verified with readiness 200 and retired bearer token 401.
