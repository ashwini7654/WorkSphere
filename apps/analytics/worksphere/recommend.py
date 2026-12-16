import asyncio
import os
from typing import Literal, Protocol
from uuid import UUID

import httpx
from pydantic import Field, StrictInt

from .metrics import Contract


class Candidate(Contract):
    task: UUID
    score: float = Field(gt=0, le=1.001, allow_inf_nan=False)
    overdue: bool


class RequestData(Contract):
    project: UUID
    candidates: list[Candidate] = Field(max_length=10)


class Advice(Contract):
    project: UUID
    source: Candidate | None
    suggestion: Literal["review_overdue", "review_match", "no_evidence"]
    mode: Literal["local", "model", "fallback"]
    tokens: int = 0


class Choice(Contract):
    index: StrictInt = Field(ge=0)


class Ranker(Protocol):
    async def choose(self, rows: list[Candidate]) -> tuple[int, int]: ...


class Remote:
    """Only numeric relevance and lateness leave the service."""

    async def choose(self, rows):
        url = os.environ["RANKER_URL"]
        if not url.startswith(("https://", "http://127.0.0.1:")):
            raise ValueError("Unsafe provider URL")
        payload = dict(model=os.environ["RANKER_MODEL"], max_tokens=32,
                       response_format={"type": "json_object"}, messages=[
                           {"role": "system", "content": "Rank v1. Prioritize overdue tasks then relevance. Return JSON with zero-based index only."},
                           {"role": "user", "content": str([(r.overdue, r.score) for r in rows])}])
        headers = {"Authorization": "Bearer " + os.environ["RANKER_KEY"]}
        async with httpx.AsyncClient(timeout=1.5, trust_env=False) as client:
            response = await client.post(url, json=payload, headers=headers)
            response.raise_for_status()
            body = response.json()
            index = Choice.model_validate_json(body["choices"][0]["message"]["content"]).index
            return index, max(0, int(body["usage"]["total_tokens"]))


def get_ranker() -> Ranker | None:
    return Remote() if os.getenv("RANKER_URL") else None


async def recommend(data: RequestData, ranker: Ranker | None) -> Advice:
    rows = data.candidates
    if not rows:
        return Advice(project=data.project, source=None, suggestion="no_evidence", mode="local")
    selected = max(rows, key=lambda r: (r.overdue, r.score))
    mode, tokens = "local", 0
    if ranker:
        mode = "fallback"
        for attempt in range(2):
            try:
                async with asyncio.timeout(2):
                    index, usage = await ranker.choose(rows)
                if not 0 <= index < len(rows):
                    break
                selected, mode, tokens = rows[index], "model", usage
                break
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code < 500 and exc.response.status_code != 429:
                    break
            except (TimeoutError, httpx.TransportError):
                pass
            except (ValueError, KeyError, TypeError, IndexError, OverflowError):
                break
            if not attempt:
                await asyncio.sleep(0.1)
    return Advice(project=data.project, source=selected, mode=mode, tokens=tokens,
                  suggestion="review_overdue" if selected.overdue else "review_match")
