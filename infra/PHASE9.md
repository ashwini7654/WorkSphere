# Phase 9 — Docker and environments

Use Docker Desktop in Linux container mode with Compose v2 or newer and Node 24+ on the host. Run commands from the repository root. No host Redis, PostgreSQL, npm install or Python environment is needed for this workflow.

## Start and verify

On a fresh checkout generate a configuration once per stage. This workspace already has all three files. The generator refuses to overwrite credentials.

```powershell
node infra/configure.mjs local
docker compose --env-file .env.local config --quiet
docker compose --env-file .env.local up --build --wait --wait-timeout 150
docker compose --env-file .env.local ps
node infra/smoke.mjs local
```

Open [the local demo](http://localhost:3100) and [API readiness](http://localhost:4100/ready). The frontend remains the isolated Phase 1 demo. Its session changes do not appear in PostgreSQL. The smoke script runs the integrated business workflow through Express, including authenticated Python calls and the worker. It creates a synthetic organization per run. Use only a disposable local test environment.

| Template | Generated file | Web / API loopback ports | Defaults |
|---|---|---|---|
| local.example | .env.local | 3100 / 4100 | Demo enabled, deterministic summaries |
| staging.example | .env.staging | 3101 / 4101 | Demo locked, deterministic summaries |
| production.example | .env.production | 3102 / 4102 | Demo locked, AI disabled |

Substitute staging or production for local in all commands. These are local configurations with separate project names, networks and named volumes. No external release, domain or TLS setup occurs. Run `docker compose --env-file .env.local stop` to stop the local stack and `docker compose --env-file .env.local up --wait` to resume. Rebuild after changing code. Keep configuration files and volumes together. PostgreSQL initialization runs only on a new volume. Rotating the database password requires updating the database role and application configuration together. Avoid removing volumes if you need the data.

## Runtime design

The root Dockerfile uses separate build and runtime stages. Node installs locked dependencies, compiles TypeScript and Next.js, then installs runtime dependencies in final images. The worker runs the same API image with a dedicated entry point. Python installs the locked package set in a virtual environment and copies it to the runtime stage. The build context uses an allowlist. Local credentials, the handbook, virtual environments and exported data stay outside images. The generated files contain random credentials and are ignored by Git. Keep them private. Avoid printing expanded Compose configuration or sharing container environment dumps.

| Service | Readiness and isolation |
|---|---|
| web | Next.js HTTP response. Gateway only. |
| api | /ready verifies database connectivity. Starts after PostgreSQL is healthy. Launch does not require model availability. |
| analytics | /ready checks the internal service key. FastAPI serves both analytics and recommendations. A separate network allows optional model egress. |
| worker | Heartbeat after a successful dispatch loop and Redis query. Expires after 30 seconds. Starts after API, Redis and database readiness. |
| postgres | pg_isready over TCP. PostgreSQL 17 has its own volume. The workspace login owns the application database without superuser access. Migrations use a transaction lock. |
| redis | Authenticated PING. Append-only persistence and no eviction. Only the worker shares its network. |

Only web and API publish host ports. The data, queue and service networks are internal. HTTP between the API and FastAPI is allowed explicitly for the private analytics address. All six services run as non-root with no-new-privileges, one CPU and 512 MiB limits each. The host PostgreSQL 19 instance is separate. The containers do not import apps/api/.env. Configure optional mail and S3 values only when intended. Shell variables take precedence over the selected environment file.

## AI runtime and failure checks

The [smoke script](smoke.mjs) verifies non-root users, health, limits, private ports, unauthorized access, invalid input, assignment, workload and delivery counts. For the demo it checks summary evidence, open-task retrieval, local recommendations and a persisted follow-up. It tests early approval rejection, approves a synthetic reminder twice and checks a single inbox effect. The Phase 7 agent and Phase 8 tools run inside Express. The mock counts visible tasks and does not contact a model or propose writes.

- AI_PROVIDER=mock uses deterministic-v1. AI_PROVIDER=compatible requires AI_BASE_URL and AI_MODEL with optional AI_KEY. AI_PROVIDER=off disables model summaries. RANKER_URL, RANKER_MODEL and RANKER_KEY control the optional Python ranker. Without it Python ranks locally. Provider failures degrade to local ranking or a safe summary error.
- EMBEDDING_MODEL=token-hash-v1 and VECTOR_STORE=postgres-array select the implemented Phase 3 retrieval pair. Other values disable search and indexing. No alternate vector store is implemented. DISABLE_SEARCH=true pauses retrieval. Reindex changed records before relying on search again.
- DISABLE_AI=true disables AI routes, recommendations, the web assistant and follow-up delivery. Normal task writes, analytics, inbox notifications and counts continue. Review paused jobs via the [Phase 7 recovery guide](../apps/api/PHASE7.md). Apply environment changes with the same Compose up command. The production-like smoke test expects disabled AI. The other two expect the mock.
- For interactive API calls follow the [login walkthrough](../apps/api/README.md) with the local API port changed to 4100. POST /api/v1/ai/project-summary with projectId, then follow the [recommendations](../apps/analytics/PHASE6.md) and [approval](../apps/api/PHASE7.md) examples using the same bearer session.

## Execution evidence

2026-12-16, Docker Desktop Linux x86-64. Local, staging and production-like stacks were each built, started and exercised. The staging and production-like stacks were stopped afterward.

```text
local       6 healthy non-root services   mock, retrieval, approval and inbox passed
staging     6 healthy non-root services   mock, retrieval, approval and inbox passed
production  6 healthy non-root services   AI returned 503, core workflows passed
local stop / start    1 synthetic task retained, all six services healthy
Redis appendonly      yes
workspace rolsuper    false
API Vitest            27 passed, 3 opt-in integration tests skipped
Web Vitest            6 passed
Python pytest         18 passed
Workspace typecheck   passed
```

The default API suite skips the standalone live Redis, FastAPI and AWS checks. The Compose smoke exercise used real containerized Redis and FastAPI. No external mail, storage or paid model calls were required.
