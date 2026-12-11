"""Bounded automatic capacity uses the ordinary locked dispatch transaction."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
SCHEDULE = "/api/v1/schedule"


@pytest.mark.parametrize("distinct_counters", [False, True], ids=["same-key-replay", "distinct-counters"])
def test_preapproved_capacity_has_no_appointment_or_fifo_side_effects(
    schedule_client: TestClient, distinct_counters: bool,
) -> None:
    c = schedule_client
    now = datetime.now(UTC).replace(second=0, microsecond=0)
    timezone = "Pacific/Honolulu" if now.hour >= 20 else "UTC"
    owner, ids = setup(c, timezone=timezone)
    other, _ = setup(c, timezone=timezone)
    desk = _member(c, owner, "receptionist")
    customer = login(c)
    counter = c.post("/api/v1/queue/counters", headers=owner,
                     json={"name": "Auto reserve QA counter", "service_id": ids["service_id"]})
    assert counter.status_code == 201, counter.text
    counter_id = counter.json()["id"]
    members = c.get("/api/v1/queue/counter-staff", headers=owner).json()
    owner_id = next(row["user_id"] for row in members if row["role"] == "owner")
    assert c.put(f"/api/v1/queue/counters/{counter_id}/assignments/{owner_id}", headers=owner,
                 json={"assigned": True}).status_code == 200
    lane = c.post("/api/v1/queue/sessions", headers=owner, json={"service_id": ids["service_id"]})
    assert lane.status_code == 201, lane.text
    root = "/api/v1/queue/sessions/" + lane.json()["id"]
    path = root + "/auto-walk-in"
    planned = c.post(SCHEDULE + "/slots", headers=owner, json=ids | {
        "starts_at": (now + timedelta(minutes=50)).isoformat(), "published": True, "buffer_min": 5,
    })
    assert planned.status_code == 201, planned.text
    appointment = c.post(SCHEDULE + "/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                         json={"slot_id": planned.json()["id"]})
    assert appointment.status_code == 201, appointment.text
    first = c.post(root + "/tokens", headers=owner | {"Idempotency-Key": "auto-1"}).json()
    second = c.post(root + "/tokens", headers=owner | {"Idempotency-Key": "auto-2"}).json()
    command = {"counter_id": counter_id, "expected_token_id": first["id"], "expected_version": first["version"],
               "auto_reserve_version": 1}
    call_key = owner | {"Idempotency-Key": uuid4().hex}
    assert c.post(root + "/call-next", headers=call_key, json=command).json()["code"] == "AUTO_WALK_IN_UNAVAILABLE"
    payload = {"professional_id": ids["professional_id"], "budget": 1, "expected_version": 0, "buffer_min": 5,
               "window_start": (now).isoformat(),
               "window_end": (now + timedelta(hours=2)).isoformat()}
    # No actor can configure another tenant's queue, even with its opaque session reference.
    assert c.put(path, headers=other, json=payload).status_code == 404
    assert c.put(path, headers=desk, json=payload).status_code == 403
    assert c.put(path, headers=owner, json=payload | {"budget": 5}).status_code == 422
    approved = c.put(path, headers=owner, json=payload)
    assert approved.status_code == 200, approved.text
    assert approved.json()["remaining"] == 1
    assert c.put(path, headers=owner, json=payload).status_code == 409
    assert c.get(root + "/dispatch-options", headers=owner).json()["auto_reserve_version"] == 1
    wrong = command | {"expected_token_id": second["id"], "expected_version": second["version"]}
    assert c.post(root + "/call-next", headers=owner | {"Idempotency-Key": uuid4().hex},
                  json=wrong).json()["code"] == "QUEUE_CHANGED"

    incident = f"{SCHEDULE}/disruptions/{uuid4()}"
    assert c.put(incident, headers=owner, json={
        "cause": "staff_absence", "professional_id": ids["professional_id"], "blocks_appointments": True,
        "start_at": now.isoformat(), "end_at": (now + timedelta(minutes=16)).isoformat(),
    }).status_code == 200
    assert c.post(root + "/call-next", headers=call_key, json=command).json()["code"] == "NO_SAFE_WALK_IN_GAP"
    assert c.get(path, headers=owner).json()["remaining"] == 1
    assert c.get(root + "/tokens", headers=owner).json() == [first, second]
    assert c.put(incident + "/resolve", headers=owner).status_code == 200

    attempts = [(call_key, command), (call_key, command)]
    if distinct_counters:
        alternate = c.post("/api/v1/queue/counters", headers=owner,
                           json={"name": "Second auto counter", "service_id": ids["service_id"]})
        assert alternate.status_code == 201, alternate.text
        alternate_id = alternate.json()["id"]
        assert c.put(f"/api/v1/queue/counters/{alternate_id}/assignments/{owner_id}", headers=owner,
                     json={"assigned": True}).status_code == 200
        attempts = [
            (call_key, command),
            (owner | {"Idempotency-Key": uuid4().hex}, command | {"counter_id": alternate_id}),
        ]

    def send(attempt):
        headers, requested = attempt
        return c.post(root + "/call-next", headers=headers, json=requested)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(send, attempts))
    expected = [201, 409] if distinct_counters else [201, 201]
    assert sorted(r.status_code for r in results) == expected, [r.text for r in results]
    winner = next(index for index, response in enumerate(results) if response.status_code == 201)
    receipt = results[winner].json()
    assert receipt["counter_id"] == attempts[winner][1]["counter_id"]
    if not distinct_counters:
        assert results[1].json() == receipt
    replay = send(attempts[winner])
    assert replay.status_code == 201 and replay.json() == receipt
    assert receipt["token_number"] == first["token_number"]
    assert receipt["slot"]["allocation"] == "walk_in" and not receipt["slot"]["published"]
    assert datetime.fromisoformat(receipt["slot"]["ends_at"]) <= datetime.fromisoformat(planned.json()["starts_at"])
    assert c.get(path, headers=owner).json()["remaining"] == 0
    assert c.get(root + "/tokens", headers=owner).json() == [second]
    assert c.get(SCHEDULE + "/bookings", headers=customer).json() == [appointment.json()]
    assert c.patch(path + "/stop", headers=desk, json={"expected_version": 1}).status_code == 403
    revoked = c.patch(path + "/stop", headers=owner, json={"expected_version": 1})
    assert revoked.json()["enabled"] is False and revoked.json()["version"] == 2
    audit = c.get("/api/v1/staff/audit", headers=owner).json()
    assert sum(row["action"] == "auto_walk_in_reserved" for row in audit) == 1
