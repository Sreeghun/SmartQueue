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


def setup(client: TestClient, *, timezone: str = "Asia/Kolkata") -> tuple[dict[str, str], dict[str, str]]:
    owner = login(client)
    t = client.post("/api/v1/tenants", headers=owner, json={"name": "Synthetic salon", "slug": f"qa-{uuid4().hex}",
                    "category": "salon", "timezone": timezone})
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
    assert c.post("/api/v1/schedule/bookings", headers=h, json=risky | {"accept_risk": False}).status_code == 409
    for invalid in ("yes", "true", 1, None):
        rejected = c.post("/api/v1/schedule/bookings", headers=h, json=risky | {"accept_risk": invalid})
        assert rejected.status_code == 422, rejected.text
    reception = c.post("/api/v1/schedule/reception-bookings", headers=owner | {"Idempotency-Key": uuid4().hex},
                       json=risky | {"accept_risk": "yes"})
    assert reception.status_code == 422, reception.text
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == []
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


def test_booking_tokens_are_unique_under_concurrent_requests(schedule_client: TestClient) -> None:
    client = schedule_client
    owner, ids = setup(client)
    first = (datetime.now(UTC) + timedelta(days=7)).date()
    last = first + timedelta(days=4)
    generated = client.post("/api/v1/schedule/slots/generate", headers=owner, json=ids | {
        "first_date": first.isoformat(), "last_date": last.isoformat(),
        "opens": "08:00", "closes": "18:00", "weekdays": list(range(7)), "buffer_min": 0,
    })
    assert generated.status_code == 201, generated.text
    response = client.get("/api/v1/schedule/slots", headers=owner)
    assert response.status_code == 200, response.text
    slots = response.json()
    assert len(slots) == 100

    def book_slot(slot: dict[str, str]) -> int:
        result = client.post(
            "/api/v1/schedule/reception-bookings",
            headers=owner | {"Idempotency-Key": uuid4().hex},
            json={"slot_id": slot["id"]},
        )
        assert result.status_code == 201, result.text
        return int(result.json()["token_number"])

    with ThreadPoolExecutor(max_workers=100) as pool:
        numbers = list(pool.map(book_slot, slots))
    assert sorted(numbers) == list(range(1, 101))


def test_token_integrity_and_staff_authorization(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer, outsider = login(c), login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    s = c.post("/api/v1/schedule/slots", headers=owner,
               json=ids | {"starts_at": start.isoformat(), "published": True})
    assert s.status_code == 201, s.text
    payload = {"slot_id": s.json()["id"]}
    headers = customer | {"Idempotency-Key": uuid4().hex}
    for extra in ({"token_number": 99}, {"payment_status": "paid"}, {"amount": 1}, {"status": "completed"}):
        assert c.post("/api/v1/schedule/bookings", headers=headers, json=payload | extra).status_code == 422
    booked = c.post("/api/v1/schedule/bookings", headers=headers, json=payload)
    assert booked.status_code == 201, booked.text
    b = booked.json()
    assert b["token_number"] == 1 and b["ahead"] is None
    assert c.post("/api/v1/schedule/bookings", headers=headers, json=payload).json()["token_number"] == 1
    assert c.get("/api/v1/schedule/queue", headers=outsider | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404
    assert c.get("/api/v1/schedule/queue").status_code == 401
    cmd = {"professional_id": ids["professional_id"], "expected_booking_id": b["id"], "expected_version": 1}
    path = "/api/v1/schedule/queue/call-next"
    assert c.post(path, headers=outsider | {"X-Tenant-ID": owner["X-Tenant-ID"]}, json=cmd).status_code == 404
    assert c.post(path, headers=owner, json=cmd).status_code == 409
    assert c.post(path, headers=owner, json=cmd | {"expected_version": 2}).json()["code"] == "QUEUE_CHANGED"
    assert c.get("/api/v1/schedule/bookings", headers=customer).headers["cache-control"] == "no-store"


def test_queue_progress_and_replay(schedule_client: TestClient) -> None:
    from sqlalchemy import update

    from app.models import ScheduleSlot

    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    reservations = []
    for offset in (0, 60):
        s = c.post("/api/v1/schedule/slots", headers=owner,
                   json=ids | {"starts_at": (start + timedelta(minutes=offset)).isoformat(), "published": True})
        assert s.status_code == 201, s.text
        r = c.post("/api/v1/schedule/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                   json={"slot_id": s.json()["id"]})
        assert r.status_code == 201, r.text
        reservations.append(r.json())
    assert [b["token_number"] for b in reservations] == [1, 2]
    # Move only disposable test fixtures into the past to exercise due service actions.
    from uuid import UUID

    now = datetime.now(UTC)
    with app.state.engine.begin() as connection:
        for b, minutes in zip(reservations, (120, 60), strict=True):
            begin = now - timedelta(minutes=minutes)
            connection.execute(update(ScheduleSlot).where(ScheduleSlot.id == UUID(b["slot"]["id"]))
                               .values(starts_at=begin, ends_at=begin + timedelta(minutes=40)))
    for b in reservations:
        r = c.patch(f"/api/v1/schedule/reception-bookings/{b['id']}", headers=owner,
                    json={"action": "check_in", "expected_version": 1})
        assert r.status_code == 200, r.text
    board = c.get("/api/v1/schedule/queue", headers=owner)
    assert board.status_code == 200, board.text
    assert [b["ahead"] for b in board.json()] == [0, 1]
    path = "/api/v1/schedule/queue/call-next"
    def command(b: dict) -> dict:
        return {"professional_id": ids["professional_id"], "expected_booking_id": b["id"], "expected_version": 2}
    assert c.post(path, headers=owner, json=command(reservations[1])).status_code == 409
    first = command(reservations[0])
    keys = [uuid4().hex for _ in range(4)]
    with ThreadPoolExecutor(max_workers=4) as pool:
        calls = list(pool.map(
            lambda key: c.post(path, headers=owner | {"Idempotency-Key": key}, json=first), keys,
        ))
    statuses = [response.status_code for response in calls]
    assert statuses.count(200) == 1 and statuses.count(409) == 3
    success = statuses.index(200)
    replay_headers = owner | {"Idempotency-Key": keys[success]}
    complete = c.patch(f"/api/v1/schedule/reception-bookings/{reservations[0]['id']}", headers=owner,
                       json={"action": "complete", "expected_version": 3})
    assert complete.status_code == 200, complete.text
    assert c.post(path, headers=owner, json=first).status_code == 409
    with ThreadPoolExecutor(max_workers=4) as pool:
        replays = list(pool.map(lambda _: c.post(path, headers=replay_headers, json=first), range(4)))
    assert all(response.status_code == 200 and response.json() == calls[success].json() for response in replays)
    assert c.post(path, headers=replay_headers, json=command(reservations[1])).json()["code"] == "IDEMPOTENCY_CONFLICT"
    assert c.post(path, headers=owner, json=command(reservations[1])).status_code == 200


def test_cross_business_overlap_and_logout(schedule_client: TestClient) -> None:
    c = schedule_client
    owner1, ids1 = setup(c)
    owner2, ids2 = setup(c)
    customer = login(c)
    start = (datetime.now(UTC) + timedelta(days=2)).isoformat()
    slots = []
    for owner, ids in ((owner1, ids1), (owner2, ids2)):
        r = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {"starts_at": start, "published": True})
        assert r.status_code == 201, r.text
        slots.append(r.json()["id"])
    def reserve(slot: str) -> int:
        return c.post("/api/v1/schedule/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                      json={"slot_id": slot}).status_code
    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(reserve, slots))
    assert sorted(statuses) == [201, 409]
    assert c.post("/api/v1/auth/logout", headers=customer).status_code == 200
    assert c.get("/api/v1/schedule/bookings", headers=customer).status_code == 401
    assert c.get("/api/v1/schedule/queue", headers=owner1).status_code == 200


def test_service_and_schedule_requests_share_lock_order(schedule_client: TestClient) -> None:
    from sqlalchemy import event

    c = schedule_client
    owner, ids = setup(c)
    outsider = login(c) | {"X-Tenant-ID": owner["X-Tenant-ID"]}
    locked_statements: list[str] = []

    def capture(_conn, _cursor, statement, _parameters, _context, _executemany):
        if "FOR UPDATE" in statement.upper():
            locked_statements.append(statement.upper())

    # Observe the actual PostgreSQL SQL: do not depend on a planner choosing
    # a particular join order to reproduce the original deadlock.
    event.listen(app.state.engine, "before_cursor_execute", capture)
    try:
        assert c.get("/api/v1/services", headers=owner).status_code == 200
        assert len(locked_statements) == 2
        assert "FOR UPDATE OF TENANTS" in locked_statements[0]
        assert "FOR UPDATE OF TENANT_MEMBERSHIPS" in locked_statements[1]
        locked_statements.clear()
        assert c.get("/api/v1/services", headers=outsider).status_code == 404
        assert c.get("/api/v1/schedule/professionals", headers=outsider).status_code == 404
        assert not locked_statements
    finally:
        event.remove(app.state.engine, "before_cursor_execute", capture)

    paths = ["/api/v1/services", "/api/v1/schedule/professionals",
             "/api/v1/schedule/slots", "/api/v1/schedule/reception-bookings",
             "/api/v1/schedule/recurring"]
    start = datetime.now(UTC) + timedelta(days=2)

    def request(i: int) -> int:
        if i % 6 == 5:
            return c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
                "starts_at": (start + timedelta(hours=i)).isoformat(), "published": True,
            }).status_code
        return c.get(paths[i % 6], headers=owner).status_code

    with ThreadPoolExecutor(max_workers=8) as pool:
        statuses = list(pool.map(request, range(36)))
    assert statuses == [200, 200, 200, 200, 200, 201] * 6


def test_reception_walk_in_check_in_is_scoped_idempotent_and_reserve_only(schedule_client: TestClient) -> None:
    from zoneinfo import ZoneInfo

    c = schedule_client
    now = datetime.now(UTC)
    timezone = "UTC" if now.hour < 20 else "Pacific/Honolulu"
    owner, ids = setup(c, timezone=timezone)
    other, _ = setup(c)
    customer = login(c)
    path = "/api/v1/schedule/reception-walk-ins"
    owner_scope = owner["X-Tenant-ID"]

    def slot(start: datetime, allocation: str) -> str:
        r = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
            "starts_at": start.isoformat(), "buffer_min": 0, "allocation": allocation,
        })
        assert r.status_code == 201, r.text
        return str(r.json()["id"])

    first = slot(now + timedelta(minutes=30), "walk_in")
    appointment = slot(now + timedelta(minutes=65), "appointment")
    future = slot(now + timedelta(days=1), "walk_in")
    assert c.get(path + "/slots").status_code == 401
    assert c.get(path + "/slots", headers=customer | {"X-Tenant-ID": owner_scope}).status_code == 404
    assert [row["id"] for row in c.get(path + "/slots", headers=owner).json()] == [first]
    with_key = owner | {"Idempotency-Key": uuid4().hex}
    assert c.post(path, headers=with_key, json={"slot_id": appointment}).status_code == 409
    assert c.post(path, headers=with_key, json={"slot_id": future}).status_code == 409
    assert c.post(path, headers=other | {"Idempotency-Key": uuid4().hex},
                  json={"slot_id": first}).status_code == 404

    accepted = c.post(path, headers=with_key, json={"slot_id": first})
    assert accepted.status_code == 201, accepted.text
    booking = accepted.json()
    assert booking["status"] == "checked_in" and booking["version"] == 1 and booking["token_number"] > 0
    assert c.post(path, headers=with_key, json={"slot_id": first}).json()["id"] == booking["id"]
    assert c.post("/api/v1/schedule/reception-bookings", headers=with_key,
                  json={"slot_id": first}).status_code == 409
    assert c.post(path, headers=with_key, json={"slot_id": future}).status_code == 409
    assert c.get(path + "/slots", headers=owner).json() == []
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == []
    # Approaching the reserve is not permission to start service before its scheduled time.
    start = c.patch(f"/api/v1/schedule/reception-bookings/{booking['id']}", headers=owner,
                    json={"action": "start", "expected_version": 1})
    assert start.status_code == 409
    second = slot(now + timedelta(minutes=100), "walk_in")

    def attempt(_: int) -> int:
        return c.post(path, headers=owner | {"Idempotency-Key": uuid4().hex},
                      json={"slot_id": second}).status_code

    with ThreadPoolExecutor(max_workers=3) as pool:
        assert sorted(pool.map(attempt, range(3))) == [201, 409, 409]
    zone = ZoneInfo(timezone)
    assert now.astimezone(zone).date() == (now + timedelta(minutes=100)).astimezone(zone).date()
