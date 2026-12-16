import asyncio
import json
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest

from worksphere.recommend import get_ranker
from worksphere.service import create_app

SAMPLES = Path(__file__).parents[1] / "samples/v2"
KEY = "test" * 12
REPORT = "/v1/analytics"
AI = "/v1/recommendations"


@pytest.fixture
def snapshot():
    return json.loads((SAMPLES / "snapshot.json").read_text())


@pytest.fixture
def advice(snapshot):
    return {"project": snapshot["project"], "candidates": [
        {"task": t["id"], "score": 0.8, "overdue": i == 1}
        for i, t in enumerate(snapshot["tasks"][1:])]}


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    for key in ("RANKER_URL", "DISABLE_AI", "ANALYTICS_SECRET"):
        monkeypatch.delenv(key, raising=False)


async def send(app, path, data=None, key=KEY):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                 base_url="http://test") as client:
        if data is None:
            return await client.get(path)
        return await client.post(path, json=data, headers={"Authorization": "Bearer " + key})


def call(*args):
    return asyncio.run(send(*args))


def test_probes_and_auth(snapshot):
    assert call(create_app(), "/health").status_code == 200
    assert call(create_app(), "/ready").status_code == 503
    assert call(create_app(KEY), "/ready").status_code == 200
    assert call(create_app(KEY), REPORT, snapshot, "wrong").status_code == 401


def test_known_metrics(snapshot):
    result = call(create_app(KEY), REPORT, snapshot)
    assert result.status_code == 200
    assert result.json() == json.loads((SAMPLES / "report.json").read_text())


def test_unknown_and_empty(snapshot):
    snapshot["tasks"][0]["finished"] = None
    result = call(create_app(KEY), REPORT, snapshot).json()
    assert result["unknown_completion_dates"] == 1 and result["mean_cycle_hours"] is None
    snapshot["tasks"] = []
    assert call(create_app(KEY), REPORT, snapshot).json()["health"] == "empty"


def test_invalid_and_duplicate(snapshot):
    snapshot["tasks"].append(snapshot["tasks"][0])
    assert call(create_app(KEY), REPORT, snapshot).status_code == 422
    snapshot["private"] = "sensitive"
    result = call(create_app(KEY), REPORT, snapshot)
    assert "sensitive" not in result.text and result.status_code == 422


def test_components_and_disable(advice, snapshot, monkeypatch):
    assert call(create_app(KEY, component="analytics"), AI, advice).status_code == 404
    assert call(create_app(KEY, component="recommendations"), REPORT, snapshot).status_code == 404
    monkeypatch.setenv("DISABLE_AI", "true")
    assert call(create_app(KEY), AI, advice).status_code == 503
    assert call(create_app(KEY), REPORT, snapshot).status_code == 200


def test_evidence_and_rate(advice):
    app = create_app(KEY, limit=2)
    assert call(app, AI, advice).json()["source"] == advice["candidates"][1]
    advice["candidates"] = []
    assert call(app, AI, advice).json()["source"] is None
    assert call(app, AI, advice).status_code == 429


def test_provider_timeout_and_invalid_choice(advice):
    app = create_app(KEY)
    ranker = AsyncMock()
    app.dependency_overrides[get_ranker] = lambda: ranker
    ranker.choose.side_effect = [TimeoutError(), TimeoutError(), (12, 1), (0, 15)]
    assert call(app, AI, advice).json()["mode"] == "fallback"
    assert ranker.choose.await_count == 2
    assert call(app, AI, advice).json()["mode"] == "fallback"
    assert call(app, AI, advice).json()["tokens"] == 15


def test_capacity(advice):
    async def exercise():
        app = create_app(KEY, concurrency=1)
        started, release = asyncio.Event(), asyncio.Event()

        class Slow:
            async def choose(self, rows):
                started.set()
                await release.wait()
                return 0, 1

        app.dependency_overrides[get_ranker] = Slow
        first = asyncio.create_task(send(app, AI, advice))
        await asyncio.wait_for(started.wait(), timeout=1)
        assert (await send(app, AI, advice)).status_code == 429
        release.set()
        assert (await first).status_code == 200

    asyncio.run(exercise())


def test_remote_adapter_uses_anonymous_features(monkeypatch, advice):
    from worksphere.recommend import Remote, RequestData

    monkeypatch.setenv("RANKER_URL", "https://provider.invalid/v1/chat/completions")
    monkeypatch.setenv("RANKER_MODEL", "fixture")
    monkeypatch.setenv("RANKER_KEY", "test-only")

    async def reply(client, url, json, headers):
        assert headers["Authorization"] == "Bearer test-only"
        assert advice["project"] not in str(json)
        assert all(row["task"] not in str(json) for row in advice["candidates"])
        return httpx.Response(200, request=httpx.Request("POST", url), json={
            "choices": [{"message": {"content": '{"index":1}'}}],
            "usage": {"total_tokens": 20},
        })

    monkeypatch.setattr(httpx.AsyncClient, "post", reply)
    rows = RequestData.model_validate(advice).candidates
    assert asyncio.run(Remote().choose(rows)) == (1, 20)
