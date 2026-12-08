"""Bound synchronous HTTP database work before requests occupy worker threads."""

import asyncio
from typing import Any

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from .schemas import Error


class DatabaseAdmission:
    """Per-process admission with bounded waiting and explicit backpressure."""

    def __init__(self, active: int = 8, waiting: int = 128, timeout: float = 8) -> None:
        self.slots = asyncio.Semaphore(active)
        self.capacity = active + waiting
        self.timeout = timeout
        self.admitted = 0

    async def acquire(self) -> bool:
        # No await between checking capacity and incrementing it.
        if self.admitted >= self.capacity:
            return False
        self.admitted += 1
        acquired = False
        try:
            async with asyncio.timeout(self.timeout):
                await self.slots.acquire()
            acquired = True
            return True
        except TimeoutError:
            return False
        finally:
            if not acquired:
                self.admitted -= 1

    def release(self) -> None:
        self.slots.release()
        self.admitted -= 1


class DatabaseAdmissionMiddleware:
    def __init__(self, app: ASGIApp, *, prefix: str) -> None:
        self.app = app
        self.prefix = prefix.rstrip("/") + "/"

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = scope.get("path", "")
        if scope["type"] != "http" or not path.startswith(self.prefix):
            await self.app(scope, receive, send)
            return
        app = scope.get("app")
        runtime: Any = getattr(app, "state", None)
        admission: DatabaseAdmission | None = getattr(runtime, "database_admission", None)
        if admission is None:
            await self.app(scope, receive, send)
            return
        if not await admission.acquire():
            body = Error(code="SERVER_BUSY", message="The service is busy. Please retry shortly.",
                         request_id=scope.get("state", {}).get("request_id", ""))
            await JSONResponse(body.model_dump(), status_code=503, headers={"Retry-After": "2"})(scope, receive, send)
            return
        try:
            # Keep the permit through response delivery and dependency cleanup.
            await self.app(scope, receive, send)
        finally:
            admission.release()
