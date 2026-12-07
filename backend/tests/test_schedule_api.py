"""PostgreSQL acceptance tests; require a migrated disposable smartqueue_test database."""
import os
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

from app.main import app


@pytest.fixture
def schedule_client(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("Requires isolated PostgreSQL test database with migrations applied.")
    parsed = make_url(url)
    if parsed.drivername != "postgresql+psycopg" or parsed.database != "smartqueue_test":
        pytest.fail("Refusing to use a database other than smartqueue_test.")
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("SMARTQUEUE_SECRET", uuid4().hex + uuid4().hex)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_MOCK_OTP", "true")
    monkeypatch.setenv("SMARTQUEUE_MOCK_OTP_CODE", "640625")
    with TestClient(app, client=(uuid4().hex, 50000)) as client:
        yield client


def login(client: TestClient) -> dict[str, str]:
    r = client.post("/api/v1/auth/register", json={"channel": "email", "identifier": f"qa+{uuid4().hex}@example.com"})
    assert r.status_code == 202, r.text
    r = client.post("/api/v1/auth/verify-otp", json={"challenge_id": r.json()["challenge_id"], "code": "640625"})
    assert r.status_code == 200, r.text
    return {"Authorization": "Bearer " + r.json()["access_token"]}


def setup(client: TestClient) -> tuple[dict[str, str], dict[str, str]]:
    owner = login(client)
    t = client.post("/api/v1/tenants", headers=owner, json={"name": "Synthetic salon", "slug": f"qa-{uuid4().hex}",
                    "category": "salon"})
    assert t.status_code == 201, t.text
    owner["X-Tenant-ID"] = t.json()["id"]
    service = client.post("/api/v1/services", headers=owner, json={"name": "Synthetic service", "duration_min": 30,
                                                                      "capacity": 1})
    assert service.status_code == 201, service.text
    professional = client.post("/api/v1/schedule/professionals", headers=owner,
                               json={"name": "Test professional", "specialty": "Test specialty"})
    assert professional.status_code == 201, professional.text
    return owner, {"service_id": service.json()["id"], "professional_id": professional.json()["id"]}


def test_protected_slots_and_booking_replay(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer, outsider = login(c), login(c)
    start = datetime.now(UTC) + timedelta(days=1)
    payload = ids | {"starts_at": start.isoformat(), "buffer_min": 10, "published": True}
    r = c.post("/api/v1/schedule/slots", headers=owner, json=payload)
    assert r.status_code == 201, r.text
    slot_id = r.json()["id"]
    assert c.post("/api/v1/schedule/slots", headers=owner, json=payload).status_code == 409
    assert c.get("/api/v1/schedule/slots", headers=outsider | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404
    assert c.post("/api/v1/schedule/bookings", headers={"Idempotency-Key": uuid4().hex}, json={"slot_id": slot_id}).status_code == 401
    deadline = (start + timedelta(minutes=5)).isoformat()
    h = customer | {"Idempotency-Key": uuid4().hex}
    risky = {"slot_id": slot_id, "deadline": deadline}
    assert c.post("/api/v1/schedule/bookings", headers=h, json=risky).status_code == 409
    body = risky | {"accept_risk": True}
    first = c.post("/api/v1/schedule/bookings", headers=h, json=body)
    assert first.status_code == 201, first.text
    replay = c.post("/api/v1/schedule/bookings", headers=h, json=body)
    assert replay.status_code == 201 and replay.json()["id"] == first.json()["id"]
    assert c.post("/api/v1/schedule/bookings", headers=h, json={"slot_id": slot_id}).status_code == 409
    assert c.post("/api/v1/schedule/reception-bookings", headers=owner | {"Idempotency-Key": uuid4().hex},
                  json={"slot_id": slot_id}).status_code == 409
    assert c.get("/api/v1/schedule/bookings", headers=outsider).json() == []
    path = f"/api/v1/schedule/bookings/{first.json()['id']}"
    assert c.patch(path, headers=outsider, json={"action": "cancel", "expected_version": 1}).status_code == 404
    assert c.patch(path, headers=customer, json={"action": "start", "expected_version": 1}).status_code == 403
    assert c.patch(path, headers=customer, json={"action": "cancel", "expected_version": 2}).status_code == 409
    assert c.patch(path, headers=customer, json={"action": "cancel", "expected_version": 1}).status_code == 200
    assert c.post("/api/v1/schedule/reception-bookings", headers=owner | {"Idempotency-Key": uuid4().hex},
                  json={"slot_id": slot_id}).status_code == 201


def test_walk_in_capacity_and_concurrent_reservation(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    r = c.post("/api/v1/schedule/slots", headers=owner,
               json=ids | {"starts_at": start.isoformat(), "allocation": "walk_in"})
    assert r.status_code == 201, r.text
    slot_id = r.json()["id"]
    assert c.post("/api/v1/schedule/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                  json={"slot_id": slot_id}).status_code == 404

    def attempt(_: int) -> int:
        return c.post("/api/v1/schedule/reception-bookings", headers=owner | {"Idempotency-Key": uuid4().hex},
                      json={"slot_id": slot_id}).status_code

    with ThreadPoolExecutor(max_workers=8) as pool:
        statuses = list(pool.map(attempt, range(12)))
    assert statuses.count(201) == 1
    assert statuses.count(409) == 11


def test_batch_schedule_generation_atomic_replay_and_public_filter(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    outsider = login(c)
    day = (datetime.now(UTC) + timedelta(days=7)).date()
    payload = ids | {"first_date": day.isoformat(), "last_date": day.isoformat(),
                     "opens": "09:00", "closes": "12:00", "weekdays": [day.weekday()],
                     "break_start": "10:20", "break_end": "10:40", "walk_in_every": 2, "buffer_min": 10}
    path = "/api/v1/schedule/slots/generate"
    assert c.post(path, headers=outsider | {"X-Tenant-ID": owner["X-Tenant-ID"]}, json=payload).status_code in (403, 404)
    first = c.post(path, headers=owner, json=payload)
    assert first.status_code == 201, first.text
    assert first.json() == {"created": 4, "existing": 0, "skipped_past": 0}
    replay = c.post(path, headers=owner, json=payload)
    assert replay.status_code == 201, replay.text
    assert replay.json()["existing"] == 4 and replay.json()["created"] == 0
    conflict = c.post(path, headers=owner, json=payload | {"opens": "08:20", "buffer_min": 0})
    assert conflict.status_code == 409
    assert len(c.get("/api/v1/schedule/slots", headers=owner).json()) == 4
    public = c.get("/api/v1/schedule/catalog", params={"tenant_id": owner["X-Tenant-ID"]})
    assert public.status_code == 200, public.text
    assert len(public.json()) == 2
    assert all(s["allocation"] == "appointment" and s["professional_id"] == ids["professional_id"] for s in public.json())
