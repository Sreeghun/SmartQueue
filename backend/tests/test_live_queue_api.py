"""Queue session transitions use tenant scope, versions and local business dates."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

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
