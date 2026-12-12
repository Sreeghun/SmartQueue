"""Run the booking span decision through the real ASGI endpoint and PostgreSQL."""
import os
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

from app import phase1_db_timing
from app.main import app
from test_customer_reschedule import key, slot
from test_schedule_api import login, setup

BOOKINGS = "/api/v1/schedule/bookings"
ACQUISITION = "wf_booking_tenant_acquire"
LOCKED_COMMIT = "wf_booking_locked_commit"
BOOKING_PHASES = {ACQUISITION, LOCKED_COMMIT}


def test_booking_phase_helper_reports_only_opted_in_test_spans(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", "1")
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    assert phase1_db_timing.booking_timing_checkpoint() is None
    scope = phase1_db_timing.start_database_timing()
    try:
        monkeypatch.setenv("SMARTQUEUE_ENV", "production")
        assert phase1_db_timing.booking_timing_checkpoint() is None
        phase1_db_timing.record_committed_booking_timing(1, 2)
        assert phase1_db_timing.database_timing_metrics() == {}

        monkeypatch.setenv("SMARTQUEUE_ENV", "test")
        instants = iter((5_000_000, 7_000_000, 18_000_000))
        monkeypatch.setattr(phase1_db_timing, "perf_counter_ns", lambda: next(instants))
        before = phase1_db_timing.booking_timing_checkpoint()
        acquired = phase1_db_timing.booking_timing_checkpoint()
        assert before is not None and acquired is not None
        assert phase1_db_timing.database_timing_metrics() == {}
        phase1_db_timing.record_committed_booking_timing(before, acquired)
        assert phase1_db_timing.database_timing_metrics() == {ACQUISITION: 2.0, LOCKED_COMMIT: 11.0}
        assert phase1_db_timing.database_timing_counts() == {ACQUISITION: 1, LOCKED_COMMIT: 1}
    finally:
        phase1_db_timing.stop_database_timing(scope)
    assert phase1_db_timing.database_timing_metrics() == {}


def test_real_booking_endpoint_only_records_new_successful_commits(monkeypatch: pytest.MonkeyPatch) -> None:
    url = os.getenv("TEST_DATABASE_URL")
    if not url:
        pytest.skip("Requires a migrated disposable PostgreSQL database.")
    parsed = make_url(url)
    if (parsed.drivername, parsed.database, parsed.host) != ("postgresql+psycopg", "smartqueue_test", "127.0.0.1"):
        pytest.fail("Requires loopback disposable smartqueue_test.")
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("SMARTQUEUE_ENABLE_MOCK_OTP", "true")
    monkeypatch.setenv("SMARTQUEUE_MOCK_OTP_CODE", "640625")
    monkeypatch.setenv("SMARTQUEUE_SECRET", uuid4().hex + uuid4().hex)
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", "1")
    snapshots: list[tuple[int, dict[str, float], dict[str, int]]] = []

    async def capture(scope, receive, send):
        if scope["type"] != "http" or scope.get("method") != "POST" or scope.get("path") != BOOKINGS:
            await app(scope, receive, send)
            return

        async def snapshot(message):
            if message["type"] == "http.response.start":
                snapshots.append((message["status"], phase1_db_timing.database_timing_metrics(),
                                  phase1_db_timing.database_timing_counts()))
            await send(message)

        token = phase1_db_timing.start_database_timing()
        try:
            await app(scope, receive, snapshot)
        finally:
            phase1_db_timing.stop_database_timing(token)

    with TestClient(capture) as client:
        owner, ids = setup(client, timezone="UTC")
        first, second = login(client), login(client)
        at = datetime.now(UTC) + timedelta(days=2)
        first_slot, other_slot = [slot(client, owner, ids, at + timedelta(hours=offset)) for offset in (0, 1)]
        headers = key(first)
        body = {"slot_id": first_slot}
        created = client.post(BOOKINGS, headers=headers, json=body)
        assert created.status_code == 201, created.text
        replay = client.post(BOOKINGS, headers=headers, json=body)
        assert replay.status_code == 201 and replay.json() == created.json()
        conflict = client.post(BOOKINGS, headers=key(second), json=body)
        assert conflict.status_code == 409 and conflict.json()["code"] == "SLOT_UNAVAILABLE", conflict.text
        monkeypatch.delenv("WINTERFELL_PHASE1_TIMINGS")
        unmeasured = client.post(BOOKINGS, headers=key(second), json={"slot_id": other_slot})
        assert unmeasured.status_code == 201, unmeasured.text

    assert [status for status, _, _ in snapshots] == [201, 201, 409, 201]
    _, durations, counts = snapshots[0]
    assert all(durations[name] > 0 and counts[name] == 1 for name in BOOKING_PHASES)
    for _, phase_durations, phase_counts in snapshots[1:]:
        assert BOOKING_PHASES.isdisjoint(phase_durations)
        assert BOOKING_PHASES.isdisjoint(phase_counts)
