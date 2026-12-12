"""Bound synchronous HTTP database work before requests occupy worker threads."""

import asyncio
import math
import os
from ipaddress import ip_address
from time import perf_counter
from typing import Any

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .schemas import Error


_TIMED_BOOKING = ("POST", "/api/v1/schedule/bookings")
_BOOKING_METRICS = ("wf_booking_tenant_acquire", "wf_booking_locked_commit")
_TIMED_REQUESTS = {
    ("GET", "/api/v1/schedule/catalog"),
    ("GET", "/api/v1/schedule/queue"),
    _TIMED_BOOKING,
}
_TIMING_PORT = 8190


def _loopback_peer(peer: Any) -> bool:
    if not isinstance(peer, (list, tuple)) or len(peer) != 2 or not isinstance(peer[0], str):
        return False
    try:
        return ip_address(peer[0]).is_loopback
    except ValueError:
        return False


def _timing_requested(scope: Scope, path: str) -> bool:
    if (scope.get("method"), path) not in _TIMED_REQUESTS:
        return False
    if os.getenv("SMARTQUEUE_ENV") != "test" or os.getenv("WINTERFELL_PHASE1_TIMINGS") != "1":
        return False
    server = scope.get("server")
    return (
        server is not None
        and _loopback_peer(server)
        and server[1] == _TIMING_PORT
        and _loopback_peer(scope.get("client"))
    )


def _timing_field(metrics: dict[str, float]) -> bytes:
    return ", ".join(
        f"{name};dur={value:.3f}" for name, value in metrics.items()
        if math.isfinite(value) and value >= 0
    ).encode("ascii")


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
        requested = _timing_requested(scope, path)
        began = perf_counter() if requested else None
        accepted = await admission.acquire()
        permitted = perf_counter() if requested else None
        if not accepted:
            body = Error(code="SERVER_BUSY", message="The service is busy. Please retry shortly.",
                         request_id=scope.get("state", {}).get("request_id", ""))
            headers = {"Retry-After": "2"}
            if began is not None and permitted is not None:
                headers["Server-Timing"] = _timing_field({"wf_admission": (permitted - began) * 1000}).decode("ascii")
            await JSONResponse(body.model_dump(), status_code=503, headers=headers)(scope, receive, send)
            return
        try:
            # Keep the permit through response delivery and dependency cleanup.
            if began is None or permitted is None:
                await self.app(scope, receive, send)
                return

            from .phase1_db_timing import database_timing_metrics, start_database_timing, stop_database_timing

            token = start_database_timing()
            try:
                async def timed_send(message: Message) -> None:
                    if message["type"] == "http.response.start":
                        metrics = {"wf_admission": (permitted - began) * 1000,
                                   "wf_app": (perf_counter() - permitted) * 1000}
                        database = database_timing_metrics()
                        metrics.update((name, database[name]) for name in ("wf_db_acquire", "wf_sql") if name in database)
                        if (scope.get("method"), path) == _TIMED_BOOKING:
                            metrics.update((name, database[name]) for name in _BOOKING_METRICS if name in database)
                        # Keep existing header entries, including earlier Server-Timing fields.
                        message = {**message, "headers": [*message.get("headers", []),
                            (b"server-timing", _timing_field(metrics))]}
                    await send(message)

                await self.app(scope, receive, timed_send)
            finally:
                stop_database_timing(token)
        finally:
            admission.release()
