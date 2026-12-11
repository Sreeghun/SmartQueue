"""Bounded automatic capacity uses the ordinary locked dispatch transaction."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import ScheduleSlot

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


@pytest.mark.parametrize("early_us", [0, 1], ids=["exact-buffer-end", "buffer-overlap"])
def test_automatic_reserve_respects_booked_equipment_boundary(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch, early_us: int,
) -> None:
    from app import schedule_api

    from test_locations import _branch, _resource

    c = schedule_client
    now = datetime.now(UTC).replace(second=0, microsecond=0)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    customer = login(c)
    queue = "/api/v1/queue"

    def create(path, data, actor=owner):
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=data)
        assert response.status_code == 201, response.text
        return response.json()

    east = _branch(c, owner, "East")
    west = _branch(c, owner, "West")
    station = _resource(c, owner, east["id"], "East shared station")
    station_elsewhere = _resource(c, owner, west["id"], "West station")
    east_assignment = {"branch_id": east["id"], "resource_id": station["id"]}
    appointment_professional = create(SCHEDULE + "/professionals", {"name": "East specialist", "specialty": "Care"})
    independent_professional = create(SCHEDULE + "/professionals", {"name": "West specialist", "specialty": "Care"})

    # Auto allocation can first start at now + 1 minute. Thirty service
    # minutes and five protected buffer minutes must fit before East's visit.
    boundary = now + timedelta(minutes=36)
    protected = create(SCHEDULE + "/slots", ids | east_assignment | {
        "professional_id": appointment_professional["id"],
        "starts_at": (boundary - timedelta(microseconds=early_us)).isoformat(),
        "published": True,
    })
    independent = create(SCHEDULE + "/slots", ids | {
        "professional_id": independent_professional["id"], "branch_id": west["id"],
        "resource_id": station_elsewhere["id"],
        "starts_at": (now + timedelta(minutes=20)).isoformat(), "published": True,
    })
    bookings = SCHEDULE + "/bookings"
    clients = (customer, login(c))
    receipts = [create(bookings, {"slot_id": slot["id"]}, actor)
                for slot, actor in zip((protected, independent), clients, strict=True)]
    counter = create(queue + "/counters", {"name": "East reception", "service_id": ids["service_id"]})
    owner_id = next(row["user_id"] for row in c.get(queue + "/counter-staff", headers=owner).json()
                    if row["role"] == "owner")
    assert c.put(f"{queue}/counters/{counter['id']}/assignments/{owner_id}", headers=owner,
                 json={"assigned": True}).status_code == 200
    lane = create(queue + "/sessions", {"service_id": ids["service_id"]})
    path = queue + "/sessions/" + lane["id"]
    waiting = [create(path + "/tokens", {}) for _ in range(2)]
    policy_path = path + "/auto-walk-in"
    approval = c.put(policy_path, headers=owner, json=east_assignment | {
        "professional_id": ids["professional_id"], "budget": 1, "expected_version": 0, "buffer_min": 5,
        "window_start": now.isoformat(), "window_end": (now + timedelta(minutes=90)).isoformat(),
    })
    assert approval.status_code == 200, approval.text

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return now.astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", Clock)
    result = c.post(path + "/call-next", headers=owner | {"Idempotency-Key": uuid4().hex}, json={
        "counter_id": counter["id"], "expected_token_id": waiting[0]["id"],
        "expected_version": waiting[0]["version"], "auto_reserve_version": approval.json()["version"],
    })
    policy = c.get(policy_path, headers=owner).json()
    live = c.get(path + "/tokens", headers=owner).json()
    if early_us:
        assert (result.status_code, result.json()["code"]) == (409, "NO_SAFE_WALK_IN_GAP")
        assert policy["remaining"] == 1 and live == waiting
    else:
        assert result.status_code == 201, result.text
        receipt = result.json()
        assert receipt["token_number"] == waiting[0]["token_number"]
        assert receipt["slot"]["branch_name"] == east["name"]
        with Session(c.app.state.engine) as db:
            reserve = db.get(ScheduleSlot, UUID(receipt["slot"]["id"]))
            assert reserve is not None and reserve.resource_id == UUID(station["id"])
        assert datetime.fromisoformat(receipt["slot"]["ends_at"]) == boundary
        assert receipt["slot"]["buffer_min"] == 5 and not receipt["slot"]["published"]
        assert policy["remaining"] == 0 and live == waiting[1:]
    for actor, receipt in zip(clients, receipts, strict=True):
        assert c.get(bookings, headers=actor).json() == [receipt]
