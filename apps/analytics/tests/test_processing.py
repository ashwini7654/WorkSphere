import json
from datetime import date
from pathlib import Path
from uuid import UUID, uuid4

import pytest

from worksphere import process
from worksphere.features import Throttled, embed
from worksphere.pipeline import Event

SAMPLE = Path(__file__).resolve().parents[1] / "samples/v1"
SOURCE = SAMPLE / "activity.ndjson"
ROW = json.loads(SOURCE.read_text().splitlines()[0])
TENANT = UUID(ROW["tenant"])
DAY = date(2026, 12, 16)


def run(out, source=SOURCE, **kwargs):
    return process(source, out, TENANT, DAY, **kwargs)


def test_sample_and_idempotent_resume(tmp_path):
    first = run(tmp_path, batch=1)
    assert first == json.loads((SAMPLE / "summary.json").read_text())
    assert (tmp_path / "tasks.csv").read_text() == (SAMPLE / "tasks.csv").read_text()
    before = (tmp_path / "features.ndjson").read_bytes()
    assert run(tmp_path, provider=lambda _: pytest.fail("repeated call")) == first
    assert (tmp_path / "features.ndjson").read_bytes() == before


def test_reject_invalid_and_empty_titles(tmp_path):
    source = tmp_path / "input"
    source.write_bytes(b"bad\n\xff\n" + json.dumps(dict(ROW, done="false")).encode()
                       + b"\n" + json.dumps(dict(ROW, title="   ")).encode())
    stats = run(tmp_path, source)
    assert (stats["rejected"], stats["chunks"], stats["tasks"]) == (3, 0, 1)


def test_empty_input_and_disabled_ai(tmp_path):
    source = tmp_path / "empty"
    source.touch()
    assert run(tmp_path, source, provider=None)["completion_pct"] == 0
    assert not (tmp_path / "features.ndjson").exists()


def test_foreign_tenant_aborts_before_publish(tmp_path):
    source = tmp_path / "mixed"
    source.write_text(json.dumps(ROW) + "\n" + json.dumps(dict(ROW, tenant=str(uuid4()))))
    with pytest.raises(PermissionError):
        run(tmp_path, source, batch=1)
    assert not (tmp_path / "summary.json").exists()


def test_resume_after_interrupt(tmp_path, monkeypatch):
    original = Event.model_validate_json
    calls = []

    def validate(line):
        calls.append(line)
        if len(calls) == 3:
            raise KeyboardInterrupt
        return original(line)

    monkeypatch.setattr(Event, "model_validate_json", staticmethod(validate))
    with pytest.raises(KeyboardInterrupt):
        run(tmp_path, batch=2)
    stats = run(tmp_path, batch=2)
    assert len(calls) == 6 and stats["duplicates"] == 1


def test_failure_recovery(tmp_path):
    seen = []

    def limited(text):
        seen.append(text)
        if text == "Audit forms":
            raise Throttled()
        return embed(text)

    result = run(tmp_path, provider=limited)
    assert seen.count("Audit forms") == 3
    assert result["feature_failures"] == 1 and result["completed"] == 1
    assert run(tmp_path)["chunks"] == 2


def test_reject_changed_job_and_oversized_input(tmp_path):
    run(tmp_path)
    source = tmp_path / "large"
    source.write_bytes(b"x" * 20000)
    with pytest.raises(ValueError, match="fresh"):
        run(tmp_path, source)
    with pytest.raises(ValueError, match="Oversize"):
        run(tmp_path / "second", source)


def test_conflicting_event_is_fatal(tmp_path):
    source = tmp_path / "conflict"
    source.write_text(json.dumps(ROW) + "\n" + json.dumps(dict(ROW, done=True)))
    with pytest.raises(ValueError, match="collision"):
        run(tmp_path, source)


def test_chunking_and_latest_version(tmp_path):
    source = tmp_path / "versions"
    source.write_text(json.dumps(dict(ROW, version=2, title="word " * 22, done=True))
                      + "\n" + json.dumps(dict(ROW, event=str(uuid4()))))
    result = run(tmp_path, source)
    assert result["chunks"] == 2 and result["completed"] == 1
