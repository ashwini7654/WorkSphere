# WorkSphere Architecture & Data Flows

## System Architecture & Network Boundaries

```mermaid
flowchart LR
    Client["Browser / API Client"] -->|HTTPS| Proxy["Caddy Reverse Proxy"]
    subgraph Gateway["gateway network"]
        Proxy --> Web["Next.js Web (:3000)"]
        Proxy --> API["Express API (:4000)"]
    end
    subgraph Data["data network (internal)"]
        PG[("PostgreSQL 17")]
    end
    subgraph Queue["queue network (internal)"]
        Redis[("Redis 7.4 (AOF, noeviction)")]
    end
    subgraph Services["services network (internal)"]
        Analytics["FastAPI Analytics & Ranker (:8100)"]
    end
    Worker["BullMQ Worker"]
    Ext["External Providers (Gmail SMTP, S3, Optional LLM)"]

    API --> PG
    API --> Analytics
    API -.-> Ext
    Worker --> PG
    Worker --> Redis
    Analytics -.-> Ext
```

Only `web` and `api` sit behind the gateway; PostgreSQL, Redis, and FastAPI stay on internal Docker networks.

## Core Database ER Diagram

Every tenant-owned table enforces composite tenant-qualified foreign keys `(tenant, id)`.

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ MEMBERSHIPS : has
    USERS ||--o{ MEMBERSHIPS : joins
    ORGANIZATIONS ||--o{ TEAMS : owns
    ORGANIZATIONS ||--o{ INVITATIONS : sends
    ORGANIZATIONS ||--o{ PROJECTS : owns
    TEAMS ||--o{ PROJECTS : groups
    PROJECTS ||--o{ MILESTONES : defines
    PROJECTS ||--o{ TASKS : contains
    MILESTONES ||--o{ TASKS : schedules
    TASKS ||--o{ COMMENTS : receives
    TASKS ||--o{ ATTACHMENTS : stores
    TASKS ||--o| DOCUMENTS : indexes
    DOCUMENTS ||--o{ CHUNKS : splits_into
    ORGANIZATIONS ||--o{ ACTIVITY : audits
    ORGANIZATIONS ||--o{ AI_REQUESTS : logs
```

## Capstone Data Flow: Concurrent Task Updates & Idempotent Notifications

Two users update the same task at nearly the same time:

```mermaid
sequenceDiagram
    participant U1 as User A (version=1)
    participant U2 as User B (version=1)
    participant API as Express API
    participant PG as PostgreSQL
    participant W as Worker + Redis

    U1->>API: PATCH /tasks/{id} { version: 1, done: true }
    U2->>API: PATCH /tasks/{id} { version: 1, title: "Updated" }
    API->>PG: BEGIN; SELECT ... FOR UPDATE (U1 acquires row lock)
    PG-->>API: version=1 matches -> UPDATE version=2
    API->>PG: INSERT activity + work_events + jobs; COMMIT
    API-->>U1: 200 OK (version=2)

    API->>PG: BEGIN; SELECT ... FOR UPDATE (U2 unblocks)
    PG-->>API: current version=2 != 1 -> ROLLBACK
    API-->>U2: 409 Conflict (reload required, no silent overwrite)

    W->>PG: Claim pending job (BullMQ retries on error/restart)
    W->>PG: INSERT inbox notification ON CONFLICT DO NOTHING (unique dedup key)
    PG-->>W: Exactly one notification delivered even after retry/lost ack
```
