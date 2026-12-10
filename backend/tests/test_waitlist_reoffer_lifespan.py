"""Opt-in acceptance for the real waitlist task started by the app lifespan."""
import os
from datetime import UTC, datetime, timedelta
from time import monotonic, sleep
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

from app.main import app
from test_appointment_offers import OFFERS, STAFF, _join, _slot
from test_schedule_api import login, setup


def test_lifespan_only_reoffers_when_enabled_and_customer_still_confirms(monkeypatch: pytest.MonkeyPatch) -> None:
    if os.environ.get("SMARTQUEUE_TEST_WAITLIST_LIFESPAN") != "1":
        pytest.skip("Requires opt-in and a freshly migrated loopback PostgreSQL test database.")
    raw_url = os.environ.get("TEST_DATABASE_URL", "")
    url = make_url(raw_url)
    assert url.drivername == "postgresql+psycopg" and url.database == "smartqueue_test"
    assert url.host in {"127.0.0.1", "::1"}
    monkeypatch.setenv("DATABASE_URL", raw_url)
    monkeypatch.setenv("SMARTQUEUE_SECRET", uuid4().hex + uuid4().hex)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_MOCK_OTP", "true")
    monkeypatch.setenv("SMARTQUEUE_MOCK_OTP_CODE", "640625")
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("SMARTQUEUE_ENABLE_WAITLIST_REOFFER", "true")
    actor = (uuid4().hex, 50000)
    bookings = "/api/v1/schedule/bookings"

    def offered_to(client: TestClient, headers: dict[str, str]) -> list[dict]:
        response = client.get(OFFERS, headers=headers)
        assert response.status_code == 200, response.json().get("code")
        return response.json()["items"]

    with TestClient(app, client=actor) as client:
        owner, ids = setup(client, timezone="UTC")
        first, second, third = (login(client) for _ in range(3))
        start = datetime.now(UTC) + timedelta(days=1)
        slot = _slot(client, owner, ids, start)
        for customer in (first, second, third):
            _join(client, customer, ids, start)
        issued = client.post(STAFF, headers=owner | {"Idempotency-Key": uuid4().hex},
                             json={"slot_id": slot, "auto_reoffer": True})
        assert issued.status_code == 201
        original_id = issued.json()["id"]
        assert offered_to(client, first)[0]["id"] == original_id
        assert client.patch(f"{OFFERS}/{original_id}/decline", headers=first,
                            json={"expected_version": 1}).status_code == 200
        assert offered_to(client, second) == []

    monkeypatch.setenv("SMARTQUEUE_ENV", "development")
    monkeypatch.delenv("SMARTQUEUE_ENABLE_WAITLIST_REOFFER")
    with TestClient(app, client=actor) as client:
        # Allow normal startup tasks to run; the actual reoffer loop starts immediately when enabled.
        for _ in range(3):
            assert offered_to(client, second) == []
            sleep(0.15)

    monkeypatch.setenv("SMARTQUEUE_ENABLE_WAITLIST_REOFFER", "true")
    with TestClient(app, client=actor) as client:
        deadline = monotonic() + 10
        replacements = offered_to(client, second)
        while not replacements and monotonic() < deadline:
            sleep(0.1)
            replacements = offered_to(client, second)
        replacement, = replacements
        assert replacement["id"] != original_id and replacement["slot_id"] == slot
        assert replacement["status"] == "offered"
        status = f"{STAFF}/{original_id}/status"
        assert client.get(status, headers=owner).json() == {"status": "declined", "replacement_status": "offered"}
        assert offered_to(client, third) == []
        assert client.get(bookings, headers=second).json() == []
        request = {"expected_version": replacement["version"]}
        accept_path = f"{OFFERS}/{replacement['id']}/accept"
        assert client.post(accept_path, headers=third | {"Idempotency-Key": uuid4().hex},
                           json=request).status_code == 404
        assert client.get(bookings, headers=second).json() == []
        created = client.post(accept_path, headers=second | {"Idempotency-Key": uuid4().hex}, json=request)
        assert created.status_code == 201
        assert client.get(status, headers=owner).json() == {"status": "declined", "replacement_status": "accepted"}
        assert [row["id"] for row in client.get(bookings, headers=second).json()] == [created.json()["id"]]
        assert offered_to(client, third) == []
