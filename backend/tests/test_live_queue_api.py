"""Queue session transitions use tenant scope, versions and local business dates."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from app import live_queue_api

from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_queue_session_lifecycle_is_tenant_scoped_and_atomic(schedule_client: TestClient) -> None:
    c = schedule_client
    zone = "Pacific/Honolulu"
    owner, resources = setup(c, timezone=zone)
    other, other_resources = setup(c)
    outsider = login(c) | {"X-Tenant-ID": owner["X-Tenant-ID"]}
    path = "/api/v1/queue/sessions"
    assert c.get(path).status_code == 401
    assert c.get(path, headers=outsider).status_code == 404
    assert c.post(path, headers=owner, json={"service_id": other_resources["service_id"]}).status_code == 404

    initial_slot = c.post("/api/v1/schedule/slots", headers=owner, json=resources | {
        "starts_at": (datetime.now(UTC) + timedelta(hours=2)).isoformat(), "published": True,
    })
    assert initial_slot.status_code == 201, initial_slot.text
    slot_id = initial_slot.json()["id"]

    def open_session(_: int) -> tuple[int, dict[str, object]]:
        result = c.post(path, headers=owner, json={"service_id": resources["service_id"]})
        return result.status_code, result.json()

    before = datetime.now(UTC).astimezone(ZoneInfo(zone)).date().isoformat()
    with ThreadPoolExecutor(max_workers=3) as pool:
        responses = list(pool.map(open_session, range(3)))
    assert sorted(code for code, _ in responses) == [201, 409, 409]
    after = datetime.now(UTC).astimezone(ZoneInfo(zone)).date().isoformat()
    queue = next(body for code, body in responses if code == 201)
    assert queue["status"] == "open" and queue["version"] == 1
    assert queue["business_date"] in (before, after)
    change = f"{path}/{queue['id']}"
    assert c.patch(change, headers=other, json={"action": "pause", "expected_version": 1}).status_code == 404
    assert c.patch(change, headers=outsider, json={"action": "pause", "expected_version": 1}).status_code == 404
    paused = c.patch(change, headers=owner, json={"action": "pause", "expected_version": 1})
    assert paused.status_code == 200 and paused.json()["status"] == "paused" and paused.json()["version"] == 2
    assert c.post(path, headers=owner, json={"service_id": resources["service_id"]}).status_code == 409
    stale = c.patch(change, headers=owner, json={"action": "resume", "expected_version": 1})
    assert stale.status_code == 409 and stale.json()["code"] == "STALE_VERSION"
    resumed = c.patch(change, headers=owner, json={"action": "resume", "expected_version": 2})
    assert resumed.status_code == 200 and resumed.json()["status"] == "open" and resumed.json()["version"] == 3
    closed = c.patch(change, headers=owner, json={"action": "close", "expected_version": 3})
    assert closed.status_code == 200 and closed.json()["status"] == "closed"
    assert c.patch(change, headers=owner, json={"action": "resume", "expected_version": 4}).status_code == 409
    assert c.get(path, headers=owner).json() == []
    reopened = c.post(path, headers=owner, json={"service_id": resources["service_id"]})
    assert reopened.status_code == 201 and reopened.json()["id"] != queue["id"]
    assert any(row["id"] == slot_id and row["available"] for row in
               c.get("/api/v1/schedule/slots", headers=owner).json())

def test_staff_waiting_tokens_are_retry_safe_and_preserve_reservations(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, resources = setup(c, timezone="UTC")
    other, _ = setup(c)
    customer = login(c)
    root = "/api/v1/queue/sessions"
    appointment = c.post("/api/v1/schedule/slots", headers=owner, json=resources | {
        "starts_at": (datetime.now(UTC) + timedelta(hours=2)).isoformat(), "published": True,
    })
    assert appointment.status_code == 201, appointment.text
    booked = c.post("/api/v1/schedule/bookings",
                    headers=customer | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": appointment.json()["id"]})
    assert booked.status_code == 201, booked.text
    reservation = booked.json()
    lane = c.post(root, headers=owner, json={"service_id": resources["service_id"]})
    assert lane.status_code == 201, lane.text
    lane_path = f"{root}/{lane.json()['id']}"
    tokens = lane_path + "/tokens"
    assert c.get(tokens, headers=other).status_code == 404
    assert c.post(tokens, headers=customer | {"X-Tenant-ID": owner["X-Tenant-ID"],
                                            "Idempotency-Key": uuid4().hex}).status_code == 404
    assert c.post(tokens, headers=owner).status_code == 422

    key = uuid4().hex
    def issue(idempotency_key: str) -> dict[str, object]:
        result = c.post(tokens, headers=owner | {"Idempotency-Key": idempotency_key})
        assert result.status_code == 201, result.text
        return result.json()

    with ThreadPoolExecutor(max_workers=4) as pool:
        retries = list(pool.map(issue, [key] * 4))
        fresh = list(pool.map(issue, [uuid4().hex for _ in range(4)]))
    assert len({row["id"] for row in retries}) == 1
    assert len({row["token_number"] for row in [*fresh, retries[0]]}) == 5
    assert all(row["token_number"] != reservation["token_number"] for row in [*fresh, retries[0]])
    waiting = c.get(tokens, headers=owner).json()
    numbers = [row["token_number"] for row in waiting]
    assert numbers == sorted(numbers) and len(numbers) == 5
    assert set(waiting[0]) == {"id", "token_number", "status", "version", "priority_pending", "priority_bypassed"}
    blocked = c.patch(lane_path, headers=owner, json={"action": "close", "expected_version": 1})
    assert blocked.status_code == 409 and blocked.json()["code"] == "QUEUE_HAS_WAITING_TOKENS"

    target = f"{tokens}/{waiting[0]['id']}/cancel"
    assert c.patch(target, headers=other, json={"expected_version": 1}).status_code == 404
    assert c.patch(target, headers=owner, json={"expected_version": 2}).status_code == 409
    for token in waiting:
        response = c.patch(f"{tokens}/{token['id']}/cancel", headers=owner, json={"expected_version": 1})
        assert response.status_code == 200 and response.json()["status"] == "cancelled"
    assert c.get(tokens, headers=owner).json() == []
    assert c.patch(lane_path, headers=owner, json={"action": "close", "expected_version": 1}).status_code == 200
    assert c.post(tokens, headers=owner | {"Idempotency-Key": uuid4().hex}).status_code == 409
    assert c.post(tokens, headers=owner | {"Idempotency-Key": key}).json()["status"] == "cancelled"
    [preserved] = c.get("/api/v1/schedule/bookings", headers=customer).json()
    assert (preserved["id"], preserved["slot"]["id"], preserved["status"]) == (
        reservation["id"], reservation["slot"]["id"], "confirmed")



def test_resume_does_not_reopen_previous_business_day_but_staff_can_close(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="Asia/Kolkata")
    root = "/api/v1/queue/sessions"
    # The UTC date is unchanged at Kolkata midnight.
    clock = datetime(2030, 3, 3, 18, 29, tzinfo=UTC)

    class QueueClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock.astimezone(tz)

    monkeypatch.setattr(live_queue_api, "datetime", QueueClock)
    opened = c.post(root, headers=owner, json={"service_id": ids["service_id"]})
    assert opened.status_code == 201, opened.text
    lane = opened.json()
    assert lane["business_date"] == "2030-03-03"
    path = f"{root}/{lane['id']}"
    tokens = f"{path}/tokens"
    issued = c.post(tokens, headers=owner | {"Idempotency-Key": uuid4().hex})
    assert issued.status_code == 201, issued.text
    ticket = issued.json()

    def action(value: str, version: int):
        return c.patch(path, headers=owner, json={"action": value, "expected_version": version})

    assert action("pause", 1).status_code == 200
    assert action("resume", 2).status_code == 200
    assert action("pause", 3).status_code == 200
    clock += timedelta(minutes=1)
    assert clock.date().isoformat() == lane["business_date"]

    rejected = action("resume", 4)
    assert rejected.status_code == 409 and rejected.json()["code"] == "QUEUE_DAY_CHANGED"
    [still_paused] = c.get(root, headers=owner).json()
    assert still_paused == {**lane, "status": "paused", "version": 4}
    [still_waiting] = c.get(tokens, headers=owner).json()
    assert {key: still_waiting[key] for key in ticket} == ticket
    assert action("close", 4).json()["code"] == "QUEUE_HAS_WAITING_TOKENS"
    cancelled = c.patch(f"{tokens}/{ticket['id']}/cancel", headers=owner, json={"expected_version": 1})
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"
    assert action("close", 4).status_code == 200
    replacement = c.post(root, headers=owner, json={"service_id": ids["service_id"]})
    assert replacement.status_code == 201, replacement.text
    today = replacement.json()
    assert today["business_date"] == "2030-03-04" and today["id"] != lane["id"]
    assert c.get(f"{root}/{today['id']}/tokens", headers=owner).json() == []


def test_ending_walk_in_shift_preserves_checked_in_appointment_on_same_service(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import schedule_api
    from test_service_modes import _member

    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    desk = _member(c, owner, "receptionist")
    customer = login(c)
    queue = "/api/v1/queue"
    schedule = "/api/v1/schedule"

    def create(path: str, body: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=body)
        assert response.status_code == 201, response.text
        return response.json()

    counter = create(queue + "/counters", {"name": "End-of-shift desk", "service_id": ids["service_id"]})
    staff = c.get(queue + "/counter-staff", headers=owner).json()
    owner_id = next(person["user_id"] for person in staff if person["role"] == "owner")
    assigned = c.put(f"{queue}/counters/{counter['id']}/assignments/{owner_id}",
                     headers=owner, json={"assigned": True})
    assert assigned.status_code == 200, assigned.text
    opened = create(queue + "/sessions", {"service_id": ids["service_id"]})
    lane = f"{queue}/sessions/{opened['id']}"
    ticket = create(lane + "/tokens", {})
    walk_in = create(schedule + "/slots", ids | {
        "starts_at": (now + timedelta(minutes=15)).isoformat(), "allocation": "walk_in", "buffer_min": 0,
    })
    reserved = create(schedule + "/slots", ids | {
        "starts_at": (now + timedelta(minutes=60)).isoformat(), "published": True, "buffer_min": 0,
    })
    receipt = create(schedule + "/bookings", {"slot_id": reserved["id"]}, customer)
    appointment = f"{schedule}/reception-bookings/{receipt['id']}"
    checked = c.patch(appointment, headers=desk, json={"action": "check_in", "expected_version": receipt["version"]})
    assert checked.status_code == 200 and checked.json()["status"] == "checked_in", checked.text
    called = create(lane + "/call-next", {
        "counter_id": counter["id"], "slot_id": walk_in["id"],
        "expected_token_id": ticket["id"], "expected_version": ticket["version"],
    })
    visitor = f"{schedule}/reception-bookings/{called['id']}"
    close = {"action": "close", "expected_version": opened["version"]}
    refused = c.patch(lane, headers=owner, json=close)
    assert refused.status_code == 409, refused.text

    class Clock(datetime):
        at: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.at.astimezone(tz)

    Clock.at = now + timedelta(minutes=15)
    monkeypatch.setattr(schedule_api, "datetime", Clock)
    serving = c.patch(visitor, headers=owner, json={"action": "start", "expected_version": called["version"]})
    assert serving.status_code == 200 and serving.json()["status"] == "serving", serving.text
    Clock.at = now + timedelta(minutes=45)
    completed = c.patch(visitor, headers=owner, json={"action": "complete", "expected_version": serving.json()["version"]})
    assert completed.status_code == 200 and completed.json()["status"] == "completed", completed.text
    closed = c.patch(lane, headers=owner, json=close)
    assert closed.status_code == 200 and closed.json()["status"] == "closed", closed.text
    assert c.get(queue + "/sessions", headers=owner).json() == []
    [preserved] = c.get(schedule + "/bookings", headers=customer).json()
    assert (preserved["id"], preserved["version"], preserved["slot"]["id"], preserved["status"]) == (
        receipt["id"], checked.json()["version"], reserved["id"], "checked_in",
    )
    assert preserved["actual_start"] is None

    Clock.at = now + timedelta(minutes=60)
    started = c.patch(appointment, headers=desk, json={"action": "start", "expected_version": preserved["version"]})
    assert started.status_code == 200 and started.json()["status"] == "serving", started.text
    assert started.json()["token_number"] == receipt["token_number"]
    assert datetime.fromisoformat(started.json()["actual_start"]) == Clock.at
    assert c.get(queue + "/sessions", headers=owner).json() == []


def test_paused_service_keeps_reception_intake_retry_safe_and_neighbor_open(schedule_client: TestClient) -> None:
    from test_service_modes import _member

    c = schedule_client
    owner, resources = setup(c)
    desk = _member(c, owner, "receptionist")
    root = "/api/v1/queue/sessions"
    service = c.post("/api/v1/services", headers=owner, json={
        "name": "Second service", "duration_min": 30, "capacity": 1,
    })
    assert service.status_code == 201, service.text

    def open_lane(service_id: str) -> dict:
        response = c.post(root, headers=owner, json={"service_id": service_id})
        assert response.status_code == 201, response.text
        return response.json()

    primary = open_lane(resources["service_id"])
    neighbor = open_lane(service.json()["id"])
    a, b = (f"{root}/{lane['id']}" for lane in (primary, neighbor))

    def issue(path: str, key: str) -> dict:
        response = c.post(f"{path}/tokens", headers=desk | {"Idempotency-Key": key})
        assert response.status_code == 201, response.text
        return response.json()

    def waiting(path: str) -> list[str]:
        response = c.get(f"{path}/tokens", headers=desk)
        assert response.status_code == 200, response.text
        assert all(row["status"] == "waiting" for row in response.json())
        return [row["id"] for row in response.json()]

    first = issue(a, uuid4().hex)
    paused = c.patch(a, headers=owner, json={"action": "pause", "expected_version": primary["version"]})
    assert paused.status_code == 200 and paused.json()["status"] == "paused", paused.text
    key = uuid4().hex
    second = issue(a, key)
    other = issue(b, uuid4().hex)
    assert issue(a, key) == second
    assert first["token_number"] < second["token_number"] < other["token_number"]
    assert waiting(a) == [first["id"], second["id"]]
    assert waiting(b) == [other["id"]]

    resumed = c.patch(a, headers=owner, json={"action": "resume", "expected_version": paused.json()["version"]})
    assert resumed.status_code == 200 and resumed.json()["status"] == "open", resumed.text
    assert waiting(a) == [first["id"], second["id"]]
    assert waiting(b) == [other["id"]]
    listed = c.get(root, headers=owner)
    assert listed.status_code == 200, listed.text
    assert next(lane for lane in listed.json() if lane["id"] == neighbor["id"]) == neighbor
