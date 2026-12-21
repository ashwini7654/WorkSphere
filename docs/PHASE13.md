# Phase 13 — API, AI, and tool documentation

## Published Contracts

- **Express API (OpenAPI 3.1):** [docs/openapi.yaml](openapi.yaml)
- **FastAPI Analytics & Recommendations:** auto-generated at `GET http://127.0.0.1:8100/openapi.json` (interactive Swagger at `/docs`)
- **MCP Tool JSON Schemas:** [docs/mcp-tools.schema.json](mcp-tools.schema.json)
- **Postman Collection (v2.1):** [docs/worksphere.postman_collection.json](worksphere.postman_collection.json)
- **Versioned AI Registry:** [ai/registry.json](../ai/registry.json)

## AI Behavior, Grounding & Limitations

- **Prompt & agent versions:** `project-summary` uses `status-v2` (max 200 tokens, 5s timeout, 3 attempts). `task-ranker` uses `rank-v1` (max 32 tokens, 1.5s timeout, local deterministic fallback). The follow-up workflow uses `followup-state-machine@1.0.0` (15-minute approval window).
- **Provider configuration:** `AI_PROVIDER=mock | compatible | off`, `AI_BASE_URL`, `AI_MODEL`, and secret `AI_KEY` (API). `RANKER_URL`, `RANKER_MODEL`, and secret `RANKER_KEY` (FastAPI). Core CRUD and analytics continue when `DISABLE_AI=true`.
- **Retrieval & citations:** `token-hash-v1` 256-dim vectors stored in PostgreSQL `real[]` arrays. Only active, unexpired, tenant- and role-scoped task documents are returned. Summaries return `sources` (task IDs) and `promptVersion`.
- **Data retention:** `ai_requests` records metadata only (request ID, model, prompt version, attempts, outcome, duration) — never raw prompt text or model answers. `work_events`, `jobs`, and follow-up records currently have no automatic purge job.
- **Known limitations:** Heuristic regex redaction cannot catch every sensitive string; use synthetic data only. Rate limits (`12/min/IP` auth, `20/min/user` AI/analytics) are process-local. `token-hash-v1` embeddings do not understand synonyms and scan candidates per project.
- **Human approval points:** Task completion proposals (`POST /api/v1/ai/approve`) and follow-up reminders (`POST /api/v1/ai/followups/{id}` with `action: "approve"`) require explicit owner/manager confirmation tied to the task version.

## AI Request → Retrieval → Tool → Approval Workflow

```mermaid
sequenceDiagram
    participant User as Owner / Manager
    participant API as Express API
    participant DB as PostgreSQL
    participant MCP as MCP / Follow-up Workflow
    participant Worker as BullMQ Worker

    User->>API: POST /api/v1/ai/mcp (draft_followup, requestId)
    API->>DB: Verify JWT, tenant, role & insert idempotent draft
    DB-->>API: { id, state: "planned" }
    API-->>User: Draft created (no side effects)

    User->>API: POST /api/v1/ai/followups/{id} { action: "plan" }
    API->>DB: Scoped retrieval over open, unexpired tasks
    DB-->>API: Up to 10 matches (or escalate if empty)
    API->>DB: Checkpoint state="approval" (task, recipient, version)
    API-->>User: Plan ready for human review (15 min TTL)

    User->>API: POST /api/v1/ai/followups/{id} { action: "approve" }
    API->>DB: Row lock, recheck version & doc scope, enqueue job
    DB-->>API: state="queued"
    API-->>User: Approved & queued

    Worker->>DB: Recheck assignment/version & deliver reminder once
    DB-->>Worker: delivery="done" (unique dedup key)
```
