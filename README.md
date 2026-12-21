# WorkSphere
Multi-Tenant Project Management and Workflow Automation Platform

## Phase 1 — Frontend demo

Use Node 22+ and npm from the repository root. In PowerShell run

```powershell
npm ci
$env:WORKSPHERE_DEMO="true"
npm run dev -w web -- --hostname 127.0.0.1
```

Open http://localhost:3000. Keep demo mode local. Anyone with access can choose any demo role. With the flag unset, the entry point stays locked.

Choose Project manager, filter a project, create a task and mark it complete. Ask for completed tasks and inspect Sources. Switch roles via Exit demo. Members see their own work. Owners and managers can edit all demo tasks. Auditors and platform admins have read-only views.

The Next.js server page checks an opaque HTTP-only session cookie. Server actions validate writes with Zod and scope records before returning them to the interactive dashboard. Each session has isolated synthetic data in server memory for up to one hour. Logout, restart or expiry discards changes. The demo assumes one server process.

The assistant uses deterministic open/completed filters. Feedback and history are local to the current view. Cancel discards a pending result. Set DISABLE_ASSISTANT=true to hide it. Live generation, streaming, persistent records, real authentication and organization boundaries depend on later phases. Never use real data.

### Verification

Run npm test, npm run lint, npm run typecheck and npm run build from the root. Phase 1 local results on Node 26.15.0

- Vitest passed 6/6 covering creation, invalid input, permissions, scoped sources and empty results.
- ESLint, TypeScript and Next production build passed.
- HTTP smoke check against next start verified project manager sign-in, dashboard heading and seeded task.
- Browser accessibility, responsive layouts and end-to-end interaction tests remain unverified.

## Phase 2 — Express API

See the [API guide](apps/api/README.md) for setup, endpoints, project summaries and test results.

## Phase 3 — PostgreSQL and retrieval

Start with the [database setup and verification guide](apps/api/PHASE3.md).

## Phase 4 — Authentication and authorization

Use the [login walkthrough](apps/api/README.md) and [permission guide](apps/api/PHASE4.md) for the API.

## Phase 5 — Python activity processing

See the [processing guide](apps/analytics/README.md) for installation, authenticated exports, resumable reports, feature generation and benchmark results.

## Phase 6 — FastAPI analytics and recommendations

See the [service guide](apps/analytics/PHASE6.md) for deployment, authenticated requests, metric definitions and test results.

## Phase 7 — Real-time updates and queues

See the [worker and event guide](apps/api/PHASE7.md) for Redis setup, streaming, follow-up approvals and recovery.

## Phase 8 — Third-party integrations

See the [integration guide](apps/api/PHASE8.md) for invitation delivery, signed webhooks, task attachments and controlled AI tools.

## Phase 9 — Docker and environments

Use the [Compose guide](infra/PHASE9.md) to start all six services, run the AI smoke test and switch environments.

## Phase 10 — Git and engineering collaboration

See [PHASE10.md](docs/PHASE10.md) and [CONTRIBUTING.md](CONTRIBUTING.md) for branch workflow, PR/issue templates, code owners, versioned AI artifacts (`ai/registry.json`), `npm run eval:prompts`, and the rollback procedure.

## Phase 11 — CI/CD pipeline

See [PHASE11.md](docs/PHASE11.md) for the GitHub Actions CI, AI quality gate, GHCR release, approval-gated production deploy, rollback, and optional live-AI smoke workflows.

## Phase 12 — Testing strategy and AI evaluation

See [PHASE12.md](docs/PHASE12.md) for the test pyramid, Playwright E2E suite (`e2e/workspace.spec.ts`), expanded AI eval harness (`npm run eval:prompts`), and [human review rubric](ai/evals/human-rubric.md).

## Phase 13 — API, AI, and tool documentation

See [PHASE13.md](docs/PHASE13.md) for the Express OpenAPI 3.1 spec (`docs/openapi.yaml`), MCP tool JSON schemas, Postman collection, limitations, and sequence diagram.

## Phase 14 — Production deployment and AI observability

See [PHASE14.md](docs/PHASE14.md) and `infra/prod/` for the HTTPS reverse proxy (`Caddyfile`), PostgreSQL backup/restore verification scripts, and AI observability alert thresholds.

## Phase 15 — Architecture and incident response

See [ARCHITECTURE.md](docs/ARCHITECTURE.md) for system, ER, and concurrency data-flow diagrams, and [PHASE15.md](docs/PHASE15.md) for incident drills and the AI incident report.
