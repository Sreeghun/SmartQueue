"""Opt-in real Uvicorn restart acceptance against disposable PostgreSQL."""
import os
import re
import subprocess
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from time import monotonic, sleep
from uuid import UUID, uuid4

import httpx2
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.main import app
from app.models import AppointmentOffer
from test_appointment_offers import OFFERS, STAFF, _join, _slot
from test_schedule_api import login, setup


@contextmanager
def _app_process(log_file: Path) -> Iterator[httpx2.Client]:
    # Let the OS pick an available port. The subprocess uses the production
    # ASGI entry point, but only the opt-in local development worker is enabled.
    with log_file.open("w") as log:
        child = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "0"],
            cwd=Path(__file__).resolve().parents[1],
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        try:
            deadline = monotonic() + 15
            while monotonic() < deadline:
                output = log_file.read_text(encoding="utf-8")
                match = re.search(r"Uvicorn running on (http://127\.0\.0\.1:\d+)", output)
                if match:
                    with httpx2.Client(base_url=match[1], trust_env=False, timeout=5) as client:
                        assert client.get("/healthz").status_code == 200
                        yield client
                    return
                assert child.poll() is None, "Uvicorn exited before becoming ready."
                sleep(0.05)
            pytest.fail("The loopback Uvicorn process never became ready.")
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait(timeout=5)


def test_independent_processes_recover_decline_and_expiry_without_duplicate_reoffers(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path,
) -> None:
    if os.environ.get("SMARTQUEUE_TEST_WAITLIST_LIFESPAN") != "1":
        pytest.skip("Requires opt-in and a freshly migrated loopback PostgreSQL test database.")
    raw = os.environ.get("TEST_DATABASE_URL", "")
    url = make_url(raw)
    assert url.drivername == "postgresql+psycopg" and url.database == "smartqueue_test"
    assert url.host in {"127.0.0.1", "::1"}
    for key, value in {
        "DATABASE_URL": raw,
        "SMARTQUEUE_ENV": "test",
        "SMARTQUEUE_SECRET": uuid4().hex + uuid4().hex,
        "SMARTQUEUE_ENABLE_MOCK_OTP": "true",
        "SMARTQUEUE_MOCK_OTP_CODE": "640625",
        "SMARTQUEUE_ENABLE_MOBILE_PUSH": "false",
        "SMARTQUEUE_ENABLE_WAITLIST_REOFFER": "true",
    }.items():
        monkeypatch.setenv(key, value)

    actors = []
    with TestClient(app, client=(uuid4().hex, 50000)) as seed:
        for _ in range(2):
            owner, ids = setup(seed, timezone="UTC")
            customers = [login(seed) for _ in range(3)]
            start = datetime.now(UTC) + timedelta(days=1)
            slot = _slot(seed, owner, ids, start)
            for customer in customers:
                _join(seed, customer, ids, start)
            created = seed.post(STAFF, headers=owner | {"Idempotency-Key": uuid4().hex},
                                json={"slot_id": slot, "auto_reoffer": True})
            assert created.status_code == 201, created.text
            actors.append((owner, customers, slot, created.json()["id"]))
        owner, (first, second, third), slot, original = actors[0]
        result = seed.patch(f"{OFFERS}/{original}/decline", headers=first, json={"expected_version": 1})
        assert result.status_code == 200, result.text

    def offers(client: httpx2.Client, customer: dict[str, str]) -> list[dict]:
        response = client.get(OFFERS, headers=customer)
        assert response.status_code == 200, response.text
        return response.json()["items"]

    def replacement(client: httpx2.Client, customer: dict[str, str], expected_slot: str) -> dict:
        deadline = monotonic() + 12
        while monotonic() < deadline:
            items = offers(client, customer)
            if items:
                row, = items
                assert row["slot_id"] == expected_slot and row["status"] == "offered"
                return row
            sleep(0.1)
        pytest.fail("The restarted process did not stage the durable replacement.")

    monkeypatch.setenv("SMARTQUEUE_ENV", "development")
    booking_path = "/api/v1/schedule/bookings"
    with _app_process(tmp_path / "first.log") as process:
        first_replacement = replacement(process, second, slot)
        assert offers(process, third) == []
        assert process.get(booking_path, headers=second).json() == []
        declined = process.patch(f"{OFFERS}/{first_replacement['id']}/decline", headers=second,
                                 json={"expected_version": first_replacement["version"]})
        assert declined.status_code == 200, declined.text

    # Persist expiry with no web worker alive, so the next process must recover
    # fresh work rather than merely return a replacement saved by its predecessor.
    second_owner, (_, next_customer, _), second_slot, expires = actors[1]
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    with TestClient(app) as seed, Session(seed.app.state.engine) as db, db.begin():
        row = db.get(AppointmentOffer, UUID(expires))
        assert row is not None and row.status == "offered"
        now = datetime.now(UTC)
        row.created_at = now - timedelta(minutes=2)
        row.expires_at = now - timedelta(seconds=1)

    monkeypatch.setenv("SMARTQUEUE_ENV", "development")
    with _app_process(tmp_path / "restarted.log") as restarted:
        recovered = replacement(restarted, next_customer, second_slot)
        assert restarted.get(f"{STAFF}/{expires}/status", headers=second_owner).json() == {
            "status": "expired", "replacement_status": "offered",
        }
        assert restarted.get(f"{STAFF}/{original}/status", headers=owner).json() == {
            "status": "declined", "replacement_status": "declined",
        }
        assert offers(restarted, third) == []
        assert restarted.get(booking_path, headers=next_customer).json() == []
        accepted = restarted.post(f"{OFFERS}/{recovered['id']}/accept",
                                  headers=next_customer | {"Idempotency-Key": uuid4().hex},
                                  json={"expected_version": recovered["version"]})
        assert accepted.status_code == 201, accepted.text

    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    with TestClient(app) as seed, Session(seed.app.state.engine) as db:
        for slot_id, initial, successor in ((slot, original, first_replacement["id"]),
                                            (second_slot, expires, recovered["id"])):
            saved = db.scalars(select(AppointmentOffer.id).where(AppointmentOffer.slot_id == UUID(slot_id))).all()
            assert set(map(str, saved)) == {initial, successor}
