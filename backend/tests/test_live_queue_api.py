"""Queue session transitions use tenant scope, versions and local business dates."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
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
