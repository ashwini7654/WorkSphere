# Phase 5 — Activity processing

Python 3.12+, Pydantic and pytest. From the repository root in PowerShell run

```powershell
Set-Location apps/analytics
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r requirements.lock
.venv/Scripts/python.exe -m pip install --no-build-isolation -e .
.venv/Scripts/worksphere-process.exe samples/v1/activity.ndjson runs/sample --tenant 00000000-0000-4000-8000-000000000001 --as-of 2026-12-16 --verbose
Get-Content runs/sample/summary.json
Get-Content runs/sample/tasks.csv
.venv/Scripts/python.exe -m pytest -q
.venv/Scripts/python.exe benchmark.py
```

## Run with the API

Use the [API walkthrough](../api/README.md) through login and task creation, before logout. In the same PowerShell session, from apps/analytics, run

```powershell
$run = "runs/$(New-Guid)"
New-Item -ItemType Directory -Path $run -Force | Out-Null
Invoke-WebRequest "$base/exports/activity" -Headers $headers -OutFile "$run/events.ndjson" -ErrorAction Stop
.venv/Scripts/worksphere-process.exe "$run/events.ndjson" $run --tenant $account.tenant --as-of (Get-Date -Format yyyy-MM-dd)
```

GET /api/v1/exports/activity checks the authenticated owner or manager and derives the tenant from the session. A read-only repeatable-read PostgreSQL transaction streams pages of 250 events with backpressure. Download the complete file before processing. Long downloads hold a database connection. Access is evaluated at export time. Keep the export, checkpoint and derived files private and discard them when access expires. The CLI checks the expected tenant, but cannot authenticate a local file or recall a downloaded copy.

## Data and metrics

Each UTF-8 NDJSON line has tenant, event, project and task UUIDs, a positive integer version, boolean done, nullable ISO milestone due date and nullable title. The API joins each activity event to the current surviving task. It excludes deleted tasks and omits title content for unavailable, revoked, expired or stale documents and when AI or search is disabled. An export is a current snapshot, not a historical reconstruction. The as-of date only controls overdue classification.

The synthetic v1 fixture models two versions, one repeated event, a late task and an untitled item due on the cutoff. No customer data was used. Compare the generated files with [expected CSV](samples/v1/tasks.csv) and [expected JSON](samples/v1/summary.json). Unique event count measures activity volume. Each task contributes its highest version once. Completion percentage is completed divided by total tasks. An unfinished task is overdue strictly after its milestone date. Missing deadlines remain open. These are workload indicators, not individual productivity scores.

## Recovery and feature generation

- The reusable entry point is worksphere.process(source, out, tenant, as_of). Use one writer and a fresh directory per immutable export and configuration. The processor fingerprints the input in a streaming pass. A local SQLite scratch file stores only processing state, including normalized titles, event digests, latest rows, byte offset and successful vectors. PostgreSQL remains the application database. Disk usage grows with distinct records. The default batch is 250, configurable from 1 to 1,000.
- Rerun the same command after interruption. A committed batch resumes at its next byte. Exact duplicate events are counted once. Conflicting event IDs, mismatched tenants, lines over 16 KiB and changed jobs stop processing. Invalid lines are counted and skipped. Review rejected counts before using partial results. Empty input yields an empty report. CLI status 0 means success, 1 partial results, 2 fatal input or setup error.
- Whitespace is normalized. Blank titles are skipped. The default local token-hash-v1 provider follows the API's word hashing and chunking approach. Each roughly 64-character chunk yields a normalized 256-dimensional feature vector with tenant, project, task, version and ordinal in features.ndjson. Hash collisions and Unicode tokenization differences are possible. No remote model, prompts or external tools are required. This prepares offline features without writing back into the live search index.
- Use --no-ai for reports alone. A custom provider callable takes one chunk and returns a unit vector. Give it a distinct model version, enforce a timeout in the adapter and raise Throttled on rate limiting. Timeout, connection and throttle errors receive up to three attempts with 50/100 ms backoff. A failed task is retried on the next run. Calls may repeat after interruption, so adapters must tolerate replay. Successful tasks and reports remain available. Verbose logs report offsets and failure counts without source text.

## Verification on 2026-12-16

Python 3.12.7, Windows, batch 250. The benchmark checks distinct tasks, events and an even split of completed and overdue work. It measures the reporting path with embeddings disabled. tracemalloc excludes native SQLite allocations, operating system caches and total process memory.

```text
pytest                         9 passed in 0.88s
1,000 rows                     0.15s   peak traced Python allocations 267 KiB
20,000 rows                    2.21s   peak traced Python allocations 267 KiB
PostgreSQL 19 API tests        17 passed (17)
Web tests                      6 passed (6)
API TypeScript build           passed
API to installed CLI smoke     1 event, 1 task, 1 chunk, 0 rejected
```

The smoke check used an isolated PGlite database, real API registration and login, project and task creation, the streamed export and the installed Python command. The PostgreSQL suite separately verifies authorization, tenant isolation and suppression of revoked titles.

See [Phase 6](PHASE6.md) for the FastAPI services.
