"""Process one immutable, authorized NDJSON export per working directory."""
import csv
import hashlib
import json
import logging
import sqlite3
from contextlib import closing
from datetime import date
from pathlib import Path
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from .features import Provider, chunks, embed, generate

log = logging.getLogger(__name__)


class Event(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    tenant: UUID
    event: UUID
    project: UUID
    task: UUID
    version: int = Field(gt=0, le=2147483647)
    title: str | None = Field(max_length=120)
    due: date | None
    done: bool

    @field_validator("title")
    @classmethod
    def normalize(cls, value):
        return (" ".join(value.split()) or None) if value else None


def ingest(db, stream, tenant, batch):
    offset, rejected, duplicates = db.execute(
        "SELECT offset,rejected,duplicates FROM checkpoint"
    ).fetchone()
    stream.seek(offset)
    while True:
        with db:
            for _ in range(batch):
                line = stream.readline(16385)
                if not line:
                    break
                if len(line) > 16384:
                    raise ValueError("Oversize event")
                try:
                    row = Event.model_validate_json(line)
                except ValidationError:
                    rejected += 1
                    continue
                if row.tenant != tenant:
                    raise PermissionError("Unexpected tenant")
                fingerprint = hashlib.sha256(row.model_dump_json().encode()).digest()
                if not db.execute("INSERT OR IGNORE INTO events VALUES (?,?)",
                                  (str(row.event), fingerprint)).rowcount:
                    previous = db.execute("SELECT digest FROM events WHERE id=?",
                                          (str(row.event),)).fetchone()[0]
                    if previous != fingerprint:
                        raise ValueError("Event collision")
                    duplicates += 1
                    continue
                db.execute("""INSERT INTO tasks(id,project,version,title,due,done)
                    VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
                    project=excluded.project,version=excluded.version,title=excluded.title,
                    due=excluded.due,done=excluded.done WHERE excluded.version>tasks.version""",
                           (str(row.task), str(row.project), row.version, row.title,
                            row.due.isoformat() if row.due else None, row.done))
            db.execute("UPDATE checkpoint SET offset=?,rejected=?,duplicates=?",
                       (stream.tell(), rejected, duplicates))
        log.info("Committed through byte %d", stream.tell())
        if not line:
            return rejected, duplicates


def features(db, provider, batch):
    cursor = ""
    failed = 0
    while rows := db.execute("""SELECT id,title FROM tasks
        WHERE id>? AND title IS NOT NULL AND vectors IS NULL ORDER BY id LIMIT ?""",
                             (cursor, batch)).fetchall():
        with db:
            for cursor, title in rows:
                try:
                    vectors = [generate(provider, part) for part in chunks(title)]
                    payload = json.dumps(vectors, allow_nan=False)
                except Exception:
                    # A failing adapter cannot suppress reporting or leak its response.
                    failed += 1
                    continue
                db.execute("UPDATE tasks SET vectors=? WHERE id=?", (payload, cursor))
        log.info("Feature batch size=%d cumulative_failures=%d", len(rows), failed)
    return failed


def publish(db, out, tenant, as_of, model, stats):
    total, completed, overdue = db.execute(
        "SELECT count(*),total(done),total(done=0 AND due<?) FROM tasks",
        (as_of.isoformat(),)
    ).fetchone()
    stats.update(tenant=str(tenant), as_of=as_of.isoformat(), tasks=total,
                 completed=int(completed), overdue=int(overdue), open=total-int(completed),
                 completion_pct=round(100 * completed / total, 2) if total else 0,
                 events=db.execute("SELECT count(*) FROM events").fetchone()[0])
    with (out / "tasks.tmp").open("w", encoding="utf8", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(["task", "project", "version", "due", "status"])
        for task, project, version, due, done in db.execute(
                "SELECT id,project,version,due,done FROM tasks ORDER BY id"):
            late = due and due < as_of.isoformat()
            status = "completed" if done else "overdue" if late else "open"
            writer.writerow([task, project, version, due, status])
    if model:
        count = 0
        with (out / "features.tmp").open("w", encoding="utf8") as file:
            for task, project, version, vectors in db.execute(
                    "SELECT id,project,version,vectors FROM tasks WHERE vectors IS NOT NULL ORDER BY id"):
                for ordinal, vector in enumerate(json.loads(vectors)):
                    record = dict(tenant=str(tenant), project=project, task=task, version=version,
                                  ordinal=ordinal, model=model, embedding=vector)
                    print(json.dumps(record), file=file)
                    count += 1
        stats["chunks"] = count
        (out / "features.tmp").replace(out / "features.ndjson")
    (out / "tasks.tmp").replace(out / "tasks.csv")
    (out / "summary.tmp").write_text(json.dumps(stats, indent=2) + "\n", encoding="utf8")
    (out / "summary.tmp").replace(out / "summary.json")
    return stats


def process(source: Path, out: Path, tenant: UUID, as_of: date, *,
            batch: int = 250, provider: Provider | None = embed,
            model: str = "token-hash-v1") -> dict:
    if not 1 <= batch <= 1000 or not model.strip():
        raise ValueError("Invalid configuration")
    out.mkdir(parents=True, exist_ok=True)
    with source.open("rb") as stream, closing(sqlite3.connect(out / "state.sqlite")) as db:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
        identity = json.dumps([digest, str(tenant), as_of.isoformat(), model if provider else None])
        db.executescript("""
          PRAGMA cache_size=-2048;
          CREATE TABLE IF NOT EXISTS checkpoint(job TEXT PRIMARY KEY,offset INT,rejected INT,duplicates INT);
          CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,digest BLOB);
          CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,project TEXT,version INT,
                                         title TEXT,due TEXT,done INT,vectors TEXT);
        """)
        with db:
            stored = db.execute("SELECT job FROM checkpoint").fetchone()
            if stored and stored[0] != identity:
                raise ValueError("Use a fresh output directory")
            if not stored:
                db.execute("INSERT INTO checkpoint VALUES(?,0,0,0)", (identity,))
        rejected, duplicates = ingest(db, stream, tenant, batch)
        failures = features(db, provider, batch) if provider else 0
        return publish(db, out, tenant, as_of, model if provider else None,
                       dict(rejected=rejected, duplicates=duplicates, feature_failures=failures))
