import asyncio
import hmac
import json
import logging
import os
import time
from collections import deque

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .metrics import Report, Snapshot, calculate
from .recommend import Advice, Ranker, RequestData, get_ranker, recommend

log = logging.getLogger("uvicorn.error")
bearer = HTTPBearer(auto_error=False)


def create_app(secret=None, *, component="both", limit=60, concurrency=4):
    key = (secret or os.getenv("ANALYTICS_SECRET", "")).encode()
    app = FastAPI(title="WorkSphere " + component, version="1.0")
    slots = asyncio.Semaphore(concurrency)
    requests = deque()

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        return JSONResponse({"detail": "Invalid request"}, status_code=422)

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.get("/ready")
    async def ready():
        if len(key) < 32:
            raise HTTPException(503, "Service key missing")
        return {"status": "ready"}

    async def guard(request: Request, auth: HTTPAuthorizationCredentials | None = Depends(bearer)):
        await ready()
        if not auth or not hmac.compare_digest(auth.credentials.encode(), key):
            raise HTTPException(401, "Service authentication required")
        start = time.perf_counter()
        while requests and requests[0] <= start - 60:
            requests.popleft()
        if len(requests) >= limit or slots.locked():
            raise HTTPException(429, "Service busy")
        requests.append(start)
        async with slots:
            try:
                yield
            finally:
                log.info(json.dumps(dict(route=request.url.path,
                                         latency_ms=round((time.perf_counter()-start)*1000, 2),
                                         tokens=getattr(request.state, "tokens", 0),
                                         mode=getattr(request.state, "mode", "analytics"))))

    if component != "recommendations":
        @app.post("/v1/analytics", dependencies=[Depends(guard)])
        async def analytics(snapshot: Snapshot) -> Report:
            return await asyncio.to_thread(calculate, snapshot)

    if component != "analytics":
        @app.post("/v1/recommendations", dependencies=[Depends(guard)])
        async def suggestions(data: RequestData, request: Request,
                              ranker: Ranker | None = Depends(get_ranker)) -> Advice:
            if os.getenv("DISABLE_AI") == "true":
                raise HTTPException(503, "Recommendations disabled")
            result = await recommend(data, ranker)
            request.state.tokens, request.state.mode = result.tokens, result.mode
            return result

    return app


app = create_app()
analytics_app = create_app(component="analytics")
recommendations_app = create_app(component="recommendations")
