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


def test_stopping_automatic_capacity_leaves_active_visit_and_requires_fresh_dispatch(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import live_queue_api, schedule_api

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    patient = login(c)
    queue = "/api/v1/queue"
    start = (datetime.now(UTC) + timedelta(days=1)).replace(hour=9, minute=0, second=0, microsecond=0)

    class Clock(datetime):
        stamp = start

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", Clock)
    monkeypatch.setattr(live_queue_api, "datetime", Clock)

    def create(path: str, body: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=body)
        assert response.status_code == 201, response.text
        return response.json()

    counter = create(queue + "/counters", {"name": "Auto intake desk", "service_id": fields["service_id"]})
    staff = c.get(queue + "/counter-staff", headers=owner)
    assert staff.status_code == 200, staff.text
    owner_id = next(row["user_id"] for row in staff.json() if row["role"] == "owner")
    assigned = c.put(f"{queue}/counters/{counter['id']}/assignments/{owner_id}", headers=owner, json={"assigned": True})
    assert assigned.status_code == 200, assigned.text
    lane = create(queue + "/sessions", {"service_id": fields["service_id"]})
    path = f"{queue}/sessions/{lane['id']}"
    waiting = [create(path + "/tokens", {}) for _ in range(2)]
    slot = create(SCHEDULE + "/slots", fields | {
        "starts_at": (start + timedelta(hours=2)).isoformat(), "published": True, "buffer_min": 0,
    })
    bookings = SCHEDULE + "/bookings"
    appointment = create(bookings, {"slot_id": slot["id"]}, patient)
    policy = path + "/auto-walk-in"
    approval = {
        "professional_id": fields["professional_id"], "budget": 2, "buffer_min": 0, "expected_version": 0,
        "window_start": start.isoformat(), "window_end": (start + timedelta(hours=2)).isoformat(),
    }
    approved = c.put(policy, headers=owner, json=approval)
    assert approved.status_code == 200, approved.text

    def command(ticket: dict, version: int) -> dict:
        return {"counter_id": counter["id"], "expected_token_id": ticket["id"], "expected_version": ticket["version"],
                "auto_reserve_version": version}

    first = create(path + "/call-next", command(waiting[0], approved.json()["version"]))
    assert c.get(policy, headers=owner).json()["remaining"] == 1
    reception = f"{SCHEDULE}/reception-bookings/{first['id']}"
    Clock.stamp = datetime.fromisoformat(first["slot"]["starts_at"])
    serving = c.patch(reception, headers=owner, json={"action": "start", "expected_version": first["version"]})
    assert serving.status_code == 200 and serving.json()["status"] == "serving", serving.text
    stopped = c.patch(policy + "/stop", headers=owner, json={"expected_version": approved.json()["version"]})
    assert stopped.status_code == 200 and not stopped.json()["enabled"], stopped.text
    assert stopped.json()["remaining"] == 1
    assert c.get(queue + "/my-counters", headers=owner).json()[0]["active"]["id"] == first["id"]
    [pending] = c.get(path + "/tokens", headers=owner).json()
    assert {field: pending[field] for field in waiting[1]} == waiting[1]

    Clock.stamp += timedelta(minutes=30)
    completed = c.patch(reception, headers=owner, json={"action": "complete", "expected_version": serving.json()["version"]})
    assert completed.status_code == 200 and completed.json()["status"] == "completed", completed.text
    stale = owner | {"Idempotency-Key": uuid4().hex}
    request = command(waiting[1], approved.json()["version"])
    blocked = c.post(path + "/call-next", headers=stale, json=request)
    assert (blocked.status_code, blocked.json()["code"]) == (409, "AUTO_WALK_IN_UNAVAILABLE"), blocked.text
    [pending] = c.get(path + "/tokens", headers=owner).json()
    assert {field: pending[field] for field in waiting[1]} == waiting[1]

    renewed = c.put(policy, headers=owner, json=approval | {"budget": 1, "expected_version": stopped.json()["version"]})
    assert renewed.status_code == 200 and renewed.json()["remaining"] == 1, renewed.text
    assert c.get(queue + "/my-counters", headers=owner).json()[0]["active"] is None
    [pending] = c.get(path + "/tokens", headers=owner).json()
    assert {field: pending[field] for field in waiting[1]} == waiting[1]
    assert c.post(path + "/call-next", headers=stale, json=request).json()["code"] == "AUTO_WALK_IN_UNAVAILABLE"
    next_visit = create(path + "/call-next", command(waiting[1], renewed.json()["version"]))
    assert next_visit["token_number"] == waiting[1]["token_number"] and next_visit["id"] != first["id"]
    assert c.get(path + "/tokens", headers=owner).json() == []
    assert c.get(bookings, headers=patient).json() == [appointment]


def test_two_services_share_one_safe_equipment_gap_without_spending_loser_budget(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from threading import Barrier

    from app import live_queue_api, schedule_api
    from test_locations import _branch, _resource

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer = login(c)
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    queue = "/api/v1/queue"

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return start.astimezone(tz)

    for module in (live_queue_api, schedule_api):
        monkeypatch.setattr(module, "datetime", Clock)

    def create(path: str, body: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=body)
        assert response.status_code == 201, response.text
        return response.json()

    branch = _branch(c, owner, "Synthetic shared-equipment clinic")
    machine = _resource(c, owner, branch["id"], "One shared imaging machine")
    assigned = {"branch_id": branch["id"], "resource_id": machine["id"]}
    service = create("/api/v1/services", {"name": "Second synthetic service", "duration_min": 30, "capacity": 1})
    provider = create(SCHEDULE + "/professionals", {"name": "Second synthetic clinician", "specialty": "Care"})
    alternate = {"service_id": service["id"], "professional_id": provider["id"]}
    protected = create(SCHEDULE + "/slots", fields | assigned | {
        "starts_at": (start + timedelta(minutes=36)).isoformat(), "published": True, "buffer_min": 0,
    })
    bookings = SCHEDULE + "/bookings"
    confirmed = create(bookings, {"slot_id": protected["id"]}, customer)
    roster = c.get(queue + "/counter-staff", headers=owner)
    assert roster.status_code == 200, roster.text
    owner_id = next(row["user_id"] for row in roster.json() if row["role"] == "owner")

    cases = []
    for scope in (fields, alternate):
        offering = {"service_id": scope["service_id"]}
        counter = create(queue + "/counters", offering | {"name": "Synthetic " + scope["service_id"][:8]})
        assigned_owner = c.put(f"{queue}/counters/{counter['id']}/assignments/{owner_id}",
                               headers=owner, json={"assigned": True})
        assert assigned_owner.status_code == 200, assigned_owner.text
        lane = create(queue + "/sessions", offering)
        path = f"{queue}/sessions/{lane['id']}"
        head = create(path + "/tokens", {})
        approval = c.put(path + "/auto-walk-in", headers=owner, json=assigned | {
            "professional_id": scope["professional_id"], "budget": 1, "expected_version": 0, "buffer_min": 5,
            "window_start": start.isoformat(), "window_end": (start + timedelta(minutes=36)).isoformat(),
        })
        assert approval.status_code == 200, approval.text
        cases.append((path, head, owner | {"Idempotency-Key": uuid4().hex}, {
            "counter_id": counter["id"], "expected_token_id": head["id"], "expected_version": head["version"],
            "auto_reserve_version": approval.json()["version"],
        }))

    gate = Barrier(2, timeout=8)

    def dispatch(case):
        path, _, headers, request = case
        gate.wait()
        return c.post(path + "/call-next", headers=headers, json=request)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(dispatch, cases))
    assert sorted(result.status_code for result in results) == [201, 409], [r.text for r in results]
    for (path, head, headers, request), result in zip(cases, results, strict=True):
        policy = c.get(path + "/auto-walk-in", headers=owner).json()
        waiting = c.get(path + "/tokens", headers=owner).json()
        if result.status_code == 409:
            assert result.json()["code"] == "NO_SAFE_WALK_IN_GAP", result.text
            assert policy["remaining"] == 1 and [row["id"] for row in waiting] == [head["id"]]
        else:
            receipt = result.json()
            assert policy["remaining"] == 0 and waiting == []
            assert receipt["token_number"] == head["token_number"]
            assert datetime.fromisoformat(receipt["slot"]["ends_at"]) == start + timedelta(minutes=36)
            assert not receipt["slot"]["published"] and receipt["slot"]["allocation"] == "walk_in"
            replay = c.post(path + "/call-next", headers=headers, json=request)
            assert replay.status_code == 201 and replay.json() == receipt, replay.text
    assert c.get(bookings, headers=customer).json() == [confirmed]
