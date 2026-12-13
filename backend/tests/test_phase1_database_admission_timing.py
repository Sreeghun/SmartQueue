"""Exercise the diagnostic gates through a local synthetic ASGI application."""

import asyncio
from types import SimpleNamespace

import pytest

from app import database_admission as timing


def scope_for(gate, **overrides):
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/v1/schedule/catalog",
        "server": ("127.0.0.1", 8190),
        "client": ("127.0.0.1", 41000),
        "app": SimpleNamespace(state=SimpleNamespace(database_admission=gate)),
        "state": {"request_id": "synthetic-request"},
    }
    return {**scope, **overrides}


async def receive():
    return {"type": "http.request", "body": b""}


async def reply(scope, receive, send):
    await send({"type": "http.response.start", "status": 200, "headers": [
        (b"x-original", b"preserved"), (b"server-timing", b"origin;dur=1")
    ]})
    await send({"type": "http.response.body", "body": b"fixture"})


def run_request(gate, **overrides):
    messages = []

    async def collect(message):
        messages.append(message)

    asyncio.run(timing.DatabaseAdmissionMiddleware(reply, prefix="/api/v1")(
        scope_for(gate, **overrides), receive, collect
    ))
    return messages


@pytest.mark.parametrize(("environment", "flag", "change"), [
    ("production", "1", {}),
    ("production", "1", {"method": "POST", "path": "/api/v1/schedule/bookings"}),
    ("test", "0", {"method": "POST", "path": "/api/v1/schedule/bookings"}),
    ("development", "1", {}),
    ("test", "0", {}),
    ("test", "true", {}),
    ("test", "1", {"client": None}),
    ("test", "1", {"client": ("198.51.100.7", 41000)}),
    ("test", "1", {"server": ("0.0.0.0", 8190)}),
    ("test", "1", {"server": ("127.0.0.1", 8189)}),
    ("test", "1", {"server": ("localhost", 8190)}),
    ("test", "1", {"server": None}),
    ("test", "1", {"path": "/api/v1/schedule/catalog/details"}),
    ("test", "1", {"path": "/api/v1/schedule/catalog/"}),
    ("test", "1", {"path": "/api/v1/schedule/bookings", "method": "GET"}),
    ("test", "1", {"path": "/api/v1/schedule/queue", "method": "POST"}),
    ("test", "1", {"method": "HEAD"}),
])
def test_timing_is_absent_without_every_gate(monkeypatch, environment, flag, change):
    monkeypatch.setenv("SMARTQUEUE_ENV", environment)
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", flag)
    gate = timing.DatabaseAdmission()
    first, body = run_request(gate, **change)
    assert first["headers"] == [(b"x-original", b"preserved"), (b"server-timing", b"origin;dur=1")]
    assert body["body"] == b"fixture"
    assert gate.admitted == 0


@pytest.mark.parametrize(("method", "endpoint", "address"), [
    ("GET", "catalog", "127.0.0.1"),
    ("GET", "queue", "::1"),
    ("POST", "bookings", "127.0.0.1"),
])
def test_timing_appends_headers_on_exact_loopback_request(monkeypatch, method, endpoint, address):
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", "1")
    monkeypatch.setattr(timing, "perf_counter", iter([1., 1.002, 1.005]).__next__)
    gate = timing.DatabaseAdmission()
    first, body = run_request(gate, method=method, path=f"/api/v1/schedule/{endpoint}",
                              server=(address, 8190), client=(address, 41000))
    assert first["headers"] == [
        (b"x-original", b"preserved"), (b"server-timing", b"origin;dur=1"),
        (b"server-timing", b"wf_admission;dur=2.000, wf_app;dur=3.000"),
    ]
    assert body["body"] == b"fixture"
    assert gate.admitted == 0


@pytest.mark.parametrize(("method", "endpoint", "snapshot", "expected"), [
    ("POST", "bookings", {"wf_booking_tenant_acquire": 0.0, "wf_booking_locked_commit": 2.75},
     b", wf_booking_tenant_acquire;dur=0.000, wf_booking_locked_commit;dur=2.750"),
    ("POST", "bookings", {"wf_booking_locked_commit": 0.125},
     b", wf_booking_locked_commit;dur=0.125"),
    ("POST", "bookings", {}, b""),
    ("POST", "bookings", {"wf_booking_tenant_acquire": float("nan"), "wf_booking_locked_commit": -1}, b""),
    ("GET", "catalog", {"wf_booking_tenant_acquire": 1, "wf_booking_locked_commit": 2}, b""),
    ("GET", "queue", {"wf_booking_tenant_acquire": 1, "wf_booking_locked_commit": 2}, b""),
])
def test_booking_breakdown_only_emits_captured_metrics_on_exact_route(monkeypatch, method, endpoint, snapshot, expected):
    from app import phase1_db_timing

    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", "1")
    monkeypatch.setattr(timing, "perf_counter", iter([1., 1.002, 1.005]).__next__)
    monkeypatch.setattr(phase1_db_timing, "database_timing_metrics", lambda: {
        "wf_sql": 1, "unlisted_phase": 9, **snapshot
    })
    gate = timing.DatabaseAdmission()
    first, body = run_request(gate, method=method, path=f"/api/v1/schedule/{endpoint}")
    assert first["headers"] == [
        (b"x-original", b"preserved"), (b"server-timing", b"origin;dur=1"),
        (b"server-timing", b"wf_admission;dur=2.000, wf_app;dur=3.000, wf_sql;dur=1.000" + expected),
    ]
    assert body["body"] == b"fixture"
    assert gate.admitted == 0


def test_overload_preserves_retry_behavior_and_only_reports_admission(monkeypatch):
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", "1")
    monkeypatch.setattr(timing, "perf_counter", iter([1., 1.002]).__next__)
    gate = timing.DatabaseAdmission(active=1, waiting=0)
    messages = []

    async def send(msg):
        messages.append(msg)

    async def check():
        assert await gate.acquire()
        try:
            await timing.DatabaseAdmissionMiddleware(reply, prefix="/api/v1")(scope_for(gate), receive, send)
            assert gate.admitted == 1
        finally:
            gate.release()

    asyncio.run(check())
    assert messages[0]["status"] == 503
    assert dict(messages[0]["headers"])[b"retry-after"] == b"2"
    assert dict(messages[0]["headers"])[b"server-timing"] == b"wf_admission;dur=2.000"
    assert b"SERVER_BUSY" in messages[1]["body"]


def test_uncaught_exception_preserved_and_permit_released(monkeypatch):
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", "1")
    gate = timing.DatabaseAdmission(active=1, waiting=0)
    thrown = RuntimeError("synthetic failure")

    async def broken(scope, receive, send):
        raise thrown

    async def unexpected(msg):
        pytest.fail("exception was converted to a response")

    with pytest.raises(RuntimeError) as error:
        asyncio.run(timing.DatabaseAdmissionMiddleware(broken, prefix="/api/v1")(
            scope_for(gate), receive, unexpected
        ))
    assert error.value is thrown
    assert gate.admitted == 0


def test_overlapping_responses_isolate_database_timings_and_release_cancelled_permit(monkeypatch):
    from app.phase1_db_timing import TimedQueuePool, database_timing_metrics

    class FakeConnection:
        def rollback(self):
            pass

        def close(self):
            pass

    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", "1")
    pool = TimedQueuePool(FakeConnection)
    gate = timing.DatabaseAdmission(active=2, waiting=0)

    async def check():
        first_headers = asyncio.Event()
        hold_first_body = asyncio.Event()
        sent = {}

        async def app(scope, receive, send):
            request_id = scope["state"]["request_id"]
            assert database_timing_metrics() == {}
            if request_id == "first":
                pool.connect().close()
                assert set(database_timing_metrics()) == {"wf_db_acquire"}
            await send({"type": "http.response.start", "status": 200, "headers": []})
            if request_id == "first":
                first_headers.set()
                await hold_first_body.wait()
            await send({"type": "http.response.body", "body": b"fixture"})

        middleware = timing.DatabaseAdmissionMiddleware(app, prefix="/api/v1")

        async def request(request_id):
            async def send(message):
                if message["type"] == "http.response.start":
                    sent[request_id] = dict(message["headers"])[b"server-timing"]

            try:
                await middleware(scope_for(gate, state={"request_id": request_id}), receive, send)
            finally:
                assert database_timing_metrics() == {}

        first = asyncio.create_task(request("first"))
        try:
            await asyncio.wait_for(first_headers.wait(), timeout=2)
            assert gate.admitted == 1  # Headers don't release an active, unfinished response.
            await request("second")
            assert b"wf_db_acquire;dur=" in sent["first"]
            assert b"wf_db_acquire;dur=" not in sent["second"]
            assert b"wf_app;dur=" in sent["second"]
            assert gate.admitted == 1
        finally:
            first.cancel()
            with pytest.raises(asyncio.CancelledError):
                await first

        assert gate.admitted == 0
        await request("after_cancel")
        assert b"wf_db_acquire;dur=" not in sent["after_cancel"]
        assert gate.admitted == 0

    try:
        asyncio.run(check())
    finally:
        pool.dispose()


def test_queue_cancellation_and_streaming_body_do_not_misattribute_wait(monkeypatch):
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", "1")
    current = 1.0
    monkeypatch.setattr(timing, "perf_counter", lambda: current)
    gate = timing.DatabaseAdmission(active=1, waiting=1)
    entered = []
    responses = {}

    async def check():
        nonlocal current
        first_headers = asyncio.Event()
        finish_body = asyncio.Event()

        async def handler(scope, receive, send):
            request_id = scope["state"]["request_id"]
            entered.append(request_id)
            await send({"type": "http.response.start", "status": 200})
            if request_id == "active":
                first_headers.set()
                await finish_body.wait()
            await send({"type": "http.response.body", "body": b"fixture"})

        middleware = timing.DatabaseAdmissionMiddleware(handler, prefix="/api/v1")

        async def request(request_id):
            async def send(message):
                if message["type"] == "http.response.start":
                    responses[request_id] = (message["status"], dict(message["headers"]))

            await middleware(scope_for(gate, state={"request_id": request_id}), receive, send)

        active = asyncio.create_task(request("active"))
        await asyncio.wait_for(first_headers.wait(), timeout=2)
        assert responses["active"][1][b"server-timing"] == b"wf_admission;dur=0.000, wf_app;dur=0.000"

        cancelled = asyncio.create_task(request("cancelled_waiter"))
        await asyncio.sleep(0)
        assert gate.admitted == 2 and entered == ["active"]
        cancelled.cancel()
        with pytest.raises(asyncio.CancelledError):
            await cancelled
        assert gate.admitted == 1  # Only the queued reservation was released.
        assert "cancelled_waiter" not in responses

        current = 2.0
        waiting = asyncio.create_task(request("replacement_waiter"))
        await asyncio.sleep(0)
        assert gate.admitted == 2 and entered == ["active"]
        await request("overload")
        assert responses["overload"][0] == 503
        assert responses["overload"][1][b"retry-after"] == b"2"
        assert responses["overload"][1][b"server-timing"] == b"wf_admission;dur=0.000"
        assert entered == ["active"]

        current = 3.0
        finish_body.set()
        await asyncio.wait_for(asyncio.gather(active, waiting), timeout=2)
        assert responses["replacement_waiter"][0] == 200
        assert responses["replacement_waiter"][1][b"server-timing"] == (
            b"wf_admission;dur=1000.000, wf_app;dur=0.000"
        )
        assert entered == ["active", "replacement_waiter"]
        assert gate.admitted == 0

    asyncio.run(check())


def test_response_end_does_not_release_admission_permit_before_app_cleanup(monkeypatch):
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", "1")
    now = 1.0
    monkeypatch.setattr(timing, "perf_counter", lambda: now)
    gate = timing.DatabaseAdmission(active=1, waiting=1)

    async def check():
        nonlocal now
        body_delivered = asyncio.Event()
        cleanup_can_finish = asyncio.Event()
        sent = {"first": [], "second": []}
        entered = []
        completed_cleanup = []

        async def handler(scope, receive, send):
            nonlocal now
            request = scope["state"]["request_id"]
            entered.append(request)
            if request == "first":
                now = 1.25
            await send({"type": "http.response.start", "status": 200})
            await send({"type": "http.response.body", "body": b"fixture", "more_body": False})
            if request == "first":
                body_delivered.set()
                # The final body has already been sent when app cleanup starts.
                await cleanup_can_finish.wait()
                completed_cleanup.append(request)

        middleware = timing.DatabaseAdmissionMiddleware(handler, prefix="/api/v1")

        async def request(name):
            async def collect(message):
                sent[name].append(message)

            await middleware(scope_for(gate, state={"request_id": name}), receive, collect)

        first = asyncio.create_task(request("first"))
        await asyncio.wait_for(body_delivered.wait(), timeout=2)
        assert sent["first"][1] == {"type": "http.response.body", "body": b"fixture", "more_body": False}
        assert dict(sent["first"][0]["headers"])[b"server-timing"] == b"wf_admission;dur=0.000, wf_app;dur=250.000"
        assert gate.admitted == 1 and not first.done()

        now = 2.0
        second = asyncio.create_task(request("second"))
        await asyncio.sleep(0)
        assert gate.admitted == 2 and entered == ["first"] and sent["second"] == []
        assert completed_cleanup == []

        now = 3.5
        cleanup_can_finish.set()
        await asyncio.wait_for(asyncio.gather(first, second), timeout=2)
        assert completed_cleanup == ["first"] and entered == ["first", "second"]
        assert dict(sent["second"][0]["headers"])[b"server-timing"] == b"wf_admission;dur=1500.000, wf_app;dur=0.000"
        assert gate.admitted == 0

    asyncio.run(check())


def test_queued_timeout_reports_only_admission_and_later_retry_can_complete(monkeypatch):
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", "1")
    now = 1.0
    monkeypatch.setattr(timing, "perf_counter", lambda: now)
    gate = timing.DatabaseAdmission(active=1, waiting=1, timeout=0.05)

    async def check():
        nonlocal now
        first_started = asyncio.Event()
        finish_first = asyncio.Event()
        entered = []
        messages = {"first": [], "expired": [], "retry": []}

        async def handler(scope, receive, send):
            name = scope["state"]["request_id"]
            entered.append(name)
            await send({"type": "http.response.start", "status": 200})
            if name == "first":
                first_started.set()
                await finish_first.wait()
            await send({"type": "http.response.body", "body": b"fixture", "more_body": False})

        middleware = timing.DatabaseAdmissionMiddleware(handler, prefix="/api/v1")

        async def send_request(name):
            async def collect(message):
                messages[name].append(message)

            await middleware(scope_for(gate, state={"request_id": name}), receive, collect)

        first = asyncio.create_task(send_request("first"))
        await asyncio.wait_for(first_started.wait(), timeout=2)
        now = 2.0
        expired = asyncio.create_task(send_request("expired"))
        await asyncio.sleep(0)
        assert gate.admitted == 2 and messages["expired"] == []
        # Only the telemetry clock is synthetic; the queue timeout is real.
        now = 2.05
        await asyncio.wait_for(expired, timeout=2)
        assert messages["expired"][0]["status"] == 503
        headers = dict(messages["expired"][0]["headers"])
        assert headers[b"retry-after"] == b"2"
        assert headers[b"server-timing"] == b"wf_admission;dur=50.000"
        assert entered == ["first"] and gate.admitted == 1

        finish_first.set()
        await asyncio.wait_for(first, timeout=2)
        assert gate.admitted == 0 and not messages["first"][-1]["more_body"]
        await send_request("retry")
        assert messages["retry"][0]["status"] == 200
        assert dict(messages["retry"][0]["headers"])[b"server-timing"] == (
            b"wf_admission;dur=0.000, wf_app;dur=0.000"
        )
        assert entered == ["first", "retry"] and gate.admitted == 0

    asyncio.run(check())
