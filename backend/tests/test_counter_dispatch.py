"""Counter dispatch uses PostgreSQL serialization and protected scheduling capacity."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import schedule_api

from test_schedule_api import login, setup
from test_schedule_api import schedule_client as booking_fixture
from test_service_modes import _member

schedule_client = booking_fixture


def test_dispatch_is_assigned_fifo_idempotent_and_reserve_only(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    timezone = "UTC" if now.hour < 20 else "Pacific/Honolulu"
    owner, ids = setup(c, timezone=timezone)
    other, _ = setup(c)
    people = c.get("/api/v1/queue/counter-staff", headers=owner)
    assert people.status_code == 200, people.text
    owner_id = next(row["user_id"] for row in people.json() if row["role"] == "owner")

    def create(path: str, data: dict[str, object]) -> dict:
        response = c.post(path, headers=owner | {"Idempotency-Key": uuid4().hex}, json=data)
        assert response.status_code == 201, response.text
        return response.json()

    base = "/api/v1/queue"
    counters = [create(base + "/counters", {"name": f"Station {i}", "service_id": ids["service_id"]})["id"]
                for i in range(2)]
    lane = create(base + "/sessions", {"service_id": ids["service_id"]})
    lane_path = f"{base}/sessions/{lane['id']}"
    call = lane_path + "/call-next"
    tokens = [create(lane_path + "/tokens", {}) for _ in range(2)]
    slots = [create("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=20 + i * 40)).isoformat(),
        "buffer_min": 0,
        "allocation": allocation,
        "published": allocation == "appointment",
    })["id"] for i, allocation in enumerate(("walk_in", "appointment", "walk_in"))]
    body = {"counter_id": counters[0], "slot_id": slots[0], "expected_token_id": tokens[0]["id"],
            "expected_version": tokens[0]["version"]}
    h = owner | {"Idempotency-Key": uuid4().hex}
    assert c.post(call, headers=other | {"Idempotency-Key": uuid4().hex}, json=body).status_code == 404
    assert c.post(call, headers=h, json=body).status_code == 403
    options_path = lane_path + "/dispatch-options"
    assert c.get(options_path, headers=other).status_code == 404
    assert c.get(options_path, headers=owner).json()["counters"] == []
    for station in counters:
        response = c.put(f"{base}/counters/{station}/assignments/{owner_id}", headers=owner, json={"assigned": True})
        assert response.status_code == 200, response.text
    options = c.get(options_path, headers=owner)
    assert options.status_code == 200, options.text
    assert {item["id"] for item in options.json()["counters"]} == set(counters)
    assert [item["id"] for item in options.json()["slots"]] == [slots[0], slots[2]]
    assert c.post(call, headers=h, json=body | {"expected_token_id": tokens[1]["id"]}).status_code == 409
    assert c.post(call, headers=h, json=body | {"slot_id": slots[1]}).status_code == 409
    customer = login(c) | {"Idempotency-Key": uuid4().hex}
    reservation = c.post("/api/v1/schedule/bookings", headers=customer, json={"slot_id": slots[1]})
    assert reservation.status_code == 201, reservation.text
    pause = c.patch(lane_path, headers=owner, json={"action": "pause", "expected_version": 1})
    assert pause.status_code == 200, pause.text
    assert c.post(call, headers=h, json=body).status_code == 409
    resume = c.patch(lane_path, headers=owner, json={"action": "resume", "expected_version": 2})
    assert resume.status_code == 200, resume.text

    def attempt(index: int) -> tuple[int, dict]:
        r = c.post(call, headers=owner | {"Idempotency-Key": f"{h['Idempotency-Key']}:{index}"},
                   json=body | {"counter_id": counters[index]})
        return r.status_code, r.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, range(2)))
    assert sorted(r[0] for r in results) == [201, 409], results
    winner = next(i for i, r in enumerate(results) if r[0] == 201)
    booking = results[winner][1]
    winning_body = body | {"counter_id": counters[winner]}
    winning_h = owner | {"Idempotency-Key": f"{h['Idempotency-Key']}:{winner}"}
    assert booking["counter_id"] == counters[winner] and booking["token_number"] == tokens[0]["token_number"]
    assert c.post(call, headers=winning_h, json=winning_body).json() == booking
    assert c.post(call, headers=winning_h, json=winning_body | {"slot_id": slots[2]}).status_code == 409
    next_body = winning_body | {"expected_token_id": tokens[1]["id"], "slot_id": slots[2]}
    assert c.post(call, headers=h, json=next_body).status_code == 409
    assert c.patch(lane_path, headers=owner, json={"action": "close", "expected_version": 3}).status_code == 409
    booking_path = f"/api/v1/schedule/reception-bookings/{booking['id']}"
    assert c.patch(booking_path, headers=owner, json={"action": "start", "expected_version": 1}).status_code == 409
    class Clock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    with monkeypatch.context() as scoped:
        Clock.stamp = now + timedelta(minutes=35)
        scoped.setattr(schedule_api, "datetime", Clock)
        late = c.patch(booking_path, headers=owner, json={"action": "start", "expected_version": 1})
        assert late.status_code == 409 and "PROTECTED_APPOINTMENT" in late.text
        Clock.stamp = now + timedelta(minutes=21)
        started = c.patch(booking_path, headers=owner, json={"action": "start", "expected_version": 1})
        assert started.status_code == 200 and started.json()["status"] == "serving", started.text
        extension = c.patch(booking_path, headers=owner,
                            json={"action": "extend", "expected_version": 2, "remaining_min": 45})
        assert extension.status_code == 409 and "PROTECTED_APPOINTMENT" in extension.text
        Clock.stamp = now + timedelta(minutes=50)
        result = c.patch(booking_path, headers=owner, json={"action": "complete", "expected_version": 2})
        assert result.status_code == 200 and result.json()["status"] == "completed", result.text
    second = c.post(call, headers=h, json=next_body)
    assert second.status_code == 201, second.text
    assert c.patch(lane_path, headers=owner, json={"action": "close", "expected_version": 3}).status_code == 409
    assert c.patch(f"/api/v1/schedule/reception-bookings/{second.json()['id']}", headers=owner,
                   json={"action": "cancel", "expected_version": 1}).status_code == 200
    assert c.patch(lane_path, headers=owner, json={"action": "close", "expected_version": 3}).status_code == 200
    saved = c.get("/api/v1/schedule/bookings", headers=customer).json()
    assert [b["id"] for b in saved] == [reservation.json()["id"]] and saved[0]["status"] == "confirmed"


def test_walk_ins_wait_for_working_capacity_without_taking_appointments(schedule_client: TestClient) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    timezone = "UTC" if now.hour < 20 else "Pacific/Honolulu"
    owner, ids = setup(c, timezone=timezone)
    customer = login(c)

    def create(path: str, data: dict, headers: dict = owner) -> dict:
        response = c.post(path, headers=headers | {"Idempotency-Key": uuid4().hex}, json=data)
        assert response.status_code == 201, response.text
        return response.json()

    owner_id = next(row["user_id"] for row in c.get("/api/v1/queue/counter-staff", headers=owner).json()
                    if row["role"] == "owner")
    counter = create("/api/v1/queue/counters", {"name": "Sample station", "service_id": ids["service_id"]})
    assert c.put(f"/api/v1/queue/counters/{counter['id']}/assignments/{owner_id}",
                 headers=owner, json={"assigned": True}).status_code == 200
    lane = create("/api/v1/queue/sessions", {"service_id": ids["service_id"]})
    lane_url = f"/api/v1/queue/sessions/{lane['id']}"
    first, second = [create(lane_url + "/tokens", {}) for _ in range(2)]
    appointment = create("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=20)).isoformat(), "buffer_min": 0, "published": True,
    })
    reserved = create("/api/v1/schedule/bookings", {"slot_id": appointment["id"]}, customer)
    rejected = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": appointment["starts_at"], "buffer_min": 0, "allocation": "walk_in",
    })
    assert (rejected.status_code, rejected.json()["code"]) == (409, "OVERLAPPING_SLOT")
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == [reserved]
    branch = create("/api/v1/branches", {"name": "Test branch", "timezone": timezone})
    resource = create("/api/v1/resources", {"branch_id": branch["id"], "name": "Test chair", "kind": "chair"})
    broken = create("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=60)).isoformat(), "buffer_min": 0, "allocation": "walk_in",
        "branch_id": branch["id"], "resource_id": resource["id"],
    })
    archived = c.patch(f"/api/v1/resources/{resource['id']}", headers=owner,
                       json={"expected_version": 1, "active": False})
    assert archived.status_code == 200, archived.text

    def options() -> list:
        result = c.get(lane_url + "/dispatch-options", headers=owner)
        assert result.status_code == 200, result.text
        return result.json()["slots"]

    def waiting() -> list:
        return [row["id"] for row in c.get(lane_url + "/tokens", headers=owner).json()]

    body = {"counter_id": counter["id"], "expected_token_id": first["id"], "expected_version": first["version"]}
    for slot_id, code in ((appointment["id"], "WALK_IN_RESERVE_REQUIRED"), (broken["id"], "SLOT_UNAVAILABLE")):
        response = c.post(lane_url + "/call-next", headers=owner | {"Idempotency-Key": uuid4().hex},
                          json=body | {"slot_id": slot_id})
        assert response.status_code == 409 and response.json()["code"] == code
    def guidance() -> dict:
        response = c.get(lane_url + "/fairness", headers=owner)
        assert response.status_code == 200, response.text
        return response.json()["dispatch_guidance"]

    assert options() == []
    assert guidance() == {"state": "no_eligible_reserve", "earliest_reserve_at": None}
    assert waiting() == [first["id"], second["id"]]

    active = create("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=100)).isoformat(), "buffer_min": 0, "allocation": "walk_in",
    })
    offered = options()
    assert [row["id"] for row in offered] == [active["id"]]
    assert guidance() == {"state": "reserve_available", "earliest_reserve_at": offered[0]["starts_at"]}
    assert waiting() == [first["id"], second["id"]]
    called = create(lane_url + "/call-next", body | {"slot_id": active["id"]})
    assert called["token_number"] == first["token_number"]
    assert waiting() == [second["id"]]
    assert guidance() == {"state": "no_free_staffed_counter", "earliest_reserve_at": None}
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == [reserved]


@pytest.mark.parametrize("transition", ["confirmed", "concurrent-reception-check-in", "exact-equipment-handoff"])
def test_counter_finish_estimate_preserves_appointment_on_shared_equipment(
    schedule_client, monkeypatch, transition,
):
    from test_locations import _branch, _resource

    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    customer = login(c)

    def create(path, data, actor=owner):
        result = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=data)
        assert result.status_code == 201, result.text
        return result.json()

    alternate = create("/api/v1/schedule/professionals", {"name": "Other professional", "specialty": "Care"})
    branch = _branch(c, owner, "Shared-equipment branch")
    equipment = _resource(c, owner, branch["id"], "Shared station")
    assignment = ids | {"branch_id": branch["id"], "resource_id": equipment["id"], "buffer_min": 0}
    reserve = create("/api/v1/schedule/slots", assignment | {
        "starts_at": (now + timedelta(minutes=20)).isoformat(), "allocation": "walk_in",
    })
    protected = create("/api/v1/schedule/slots", assignment | {
        "professional_id": alternate["id"], "starts_at": (now + timedelta(minutes=60)).isoformat(),
        "allocation": "appointment", "published": True,
    })
    appointment = create("/api/v1/schedule/bookings", {"slot_id": protected["id"]}, customer)
    counter = create("/api/v1/queue/counters", {"name": "Front counter", "service_id": ids["service_id"]})
    owner_id = next(row["user_id"] for row in c.get("/api/v1/queue/counter-staff", headers=owner).json()
                    if row["role"] == "owner")
    assert c.put(f"/api/v1/queue/counters/{counter['id']}/assignments/{owner_id}",
                 headers=owner, json={"assigned": True}).status_code == 200
    lane = create("/api/v1/queue/sessions", {"service_id": ids["service_id"]})
    path = f"/api/v1/queue/sessions/{lane['id']}"
    token = create(path+"/tokens", {})
    walk_in = create(path+"/call-next", {"counter_id": counter["id"], "expected_token_id": token["id"],
                                       "expected_version": token["version"], "slot_id": reserve["id"]})
    action = f"/api/v1/schedule/reception-bookings/{walk_in['id']}"

    class Clock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    Clock.stamp = now + timedelta(minutes=21)
    monkeypatch.setattr(schedule_api, "datetime", Clock)
    assert c.patch(action, headers=owner, json={"action": "start", "expected_version": 1}).status_code == 200
    more = {"action": "extend", "expected_version": 2, "remaining_min": 45}
    status, version = "confirmed", appointment["version"]
    if transition == "concurrent-reception-check-in":
        from threading import Barrier

        reception = _member(c, owner, "receptionist")
        appointment_path = f"/api/v1/schedule/reception-bookings/{appointment['id']}"
        gate = Barrier(2, timeout=8)

        def try_extend():
            gate.wait()
            return c.patch(action, headers=owner, json=more)

        def check_in():
            gate.wait()
            return c.patch(appointment_path, headers=reception,
                           json={"action": "check_in", "expected_version": appointment["version"]})

        with ThreadPoolExecutor(max_workers=2) as pool:
            extension, check = pool.submit(try_extend), pool.submit(check_in)
            rejected, checked = extension.result(timeout=20), check.result(timeout=20)
        assert checked.status_code == 200 and checked.json()["status"] == "checked_in", checked.text
        status, version = "checked_in", checked.json()["version"]
        assert version == appointment["version"] + 1
        assert checked.json()["token_number"] == appointment["token_number"]
    else:
        rejected = c.patch(action, headers=owner, json=more)
    assert rejected.status_code == 409 and rejected.json()["code"] == "PROTECTED_APPOINTMENT", rejected.text
    safe_minutes = 39 if transition == "exact-equipment-handoff" else 10
    saved = c.patch(action, headers=owner, json=more | {"remaining_min": safe_minutes})
    assert saved.status_code == 200 and saved.json()["version"] == 3
    assert saved.json()["slot"]["id"] == reserve["id"]
    station = c.get("/api/v1/queue/my-counters", headers=owner).json()[0]["active"]
    assert datetime.fromisoformat(station["expected_end"]) == now + timedelta(minutes=21 + safe_minutes)
    current = c.get("/api/v1/schedule/bookings", headers=customer).json()[0]
    assert (current["id"], current["status"], current["version"], current["slot"]["id"]) == (
        appointment["id"], status, version, protected["id"],
    )

    if transition == "exact-equipment-handoff":
        appointment_path = f"/api/v1/schedule/reception-bookings/{appointment['id']}"
        checked = c.patch(appointment_path, headers=owner, json={"action": "check_in", "expected_version": version})
        assert checked.status_code == 200 and checked.json()["status"] == "checked_in", checked.text
        boundary = datetime.fromisoformat(protected["starts_at"])
        Clock.stamp = boundary - timedelta(microseconds=1)
        start_appointment = {"action": "start", "expected_version": checked.json()["version"]}
        too_early = c.patch(appointment_path, headers=owner, json=start_appointment)
        assert (too_early.status_code, too_early.json()["code"]) == (409, "INVALID_TRANSITION"), too_early.text

        Clock.stamp = boundary
        done = c.patch(action, headers=owner, json={"action": "complete", "expected_version": saved.json()["version"]})
        assert done.status_code == 200 and done.json()["status"] == "completed", done.text
        assert done.json()["token_number"] == token["token_number"]
        assert datetime.fromisoformat(done.json()["actual_finish"]) == boundary
        [counter_state] = c.get("/api/v1/queue/my-counters", headers=owner).json()
        assert counter_state["active"] is None
        started = c.patch(appointment_path, headers=owner, json=start_appointment)
        assert started.status_code == 200 and started.json()["status"] == "serving", started.text
        assert datetime.fromisoformat(started.json()["actual_start"]) == boundary
        assert (started.json()["id"], started.json()["slot"]["id"], started.json()["token_number"]) == (
            appointment["id"], protected["id"], appointment["token_number"],
        )


@pytest.mark.parametrize("late_by_microsecond", [False, True], ids=["exact-buffer-boundary", "past-boundary"])
def test_late_counter_start_respects_buffer_for_unbooked_published_appointment(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch, late_by_microsecond: bool,
) -> None:
    c = schedule_client
    now = datetime.now(UTC).replace(second=0, microsecond=0)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    customer = login(c)
    booking_path = "/api/v1/schedule/bookings"
    queue = "/api/v1/queue"

    def create(path: str, data: dict, actor: dict = owner) -> dict:
        reply = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=data)
        assert reply.status_code == 201, reply.text
        return reply.json()

    reserve = create("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=20)).isoformat(),
        "allocation": "walk_in", "published": False, "buffer_min": 5,
    })
    protected_at = now + timedelta(minutes=60)
    unbooked = create("/api/v1/schedule/slots", ids | {
        "starts_at": protected_at.isoformat(), "published": True, "buffer_min": 0,
    })
    later = create("/api/v1/schedule/slots", ids | {
        "starts_at": (protected_at + timedelta(minutes=40)).isoformat(), "published": True, "buffer_min": 0,
    })
    future_customer = login(c)
    future_receipt = create(booking_path, {"slot_id": later["id"]}, future_customer)

    counter = create(queue + "/counters", {"name": "Appointment protection desk", "service_id": ids["service_id"]})
    owner_id = next(row["user_id"] for row in c.get(queue + "/counter-staff", headers=owner).json()
                    if row["role"] == "owner")
    assert c.put(f"{queue}/counters/{counter['id']}/assignments/{owner_id}", headers=owner,
                 json={"assigned": True}).status_code == 200
    lane = create(queue + "/sessions", {"service_id": ids["service_id"]})
    lane_path = f"{queue}/sessions/{lane['id']}"
    token = create(lane_path + "/tokens", {})
    walk_in = create(lane_path + "/call-next", {"counter_id": counter["id"], "slot_id": reserve["id"],
                                              "expected_token_id": token["id"],
                                              "expected_version": token["version"]})
    actual_start = protected_at - timedelta(minutes=35) + timedelta(microseconds=int(late_by_microsecond))

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return actual_start.astimezone(tz)

    with monkeypatch.context() as scoped:
        scoped.setattr(schedule_api, "datetime", Clock)
        result = c.patch(f"/api/v1/schedule/reception-bookings/{walk_in['id']}", headers=owner,
                         json={"action": "start", "expected_version": walk_in["version"]})
    active = c.get(queue + "/my-counters", headers=owner).json()[0]["active"]
    if late_by_microsecond:
        assert (result.status_code, result.json()["code"]) == (409, "PROTECTED_APPOINTMENT")
        assert active["status"] == "checked_in" and active.get("expected_end") is None
        assert active["version"] == walk_in["version"]
    else:
        assert result.status_code == 200, result.text
        assert active["status"] == "serving" and active["version"] == walk_in["version"] + 1
        assert datetime.fromisoformat(active["expected_end"]) == protected_at - timedelta(minutes=5)
    assert c.get(booking_path, headers=future_customer).json() == [future_receipt]
    assert create(booking_path, {"slot_id": unbooked["id"]}, customer)["status"] == "confirmed"


@pytest.mark.parametrize(("already_serving", "action", "terminal"), [
    (False, "cancel", "cancelled"),
    (True, "complete", "completed"),
], ids=["called", "serving"])
def test_paused_service_keeps_existing_work_and_does_not_stop_adjacent_staff_counter(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
    already_serving: bool, action: str, terminal: str,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    zone = "UTC" if now.hour < 20 else "Pacific/Honolulu"
    owner, ids = setup(c, timezone=zone)
    operator = _member(c, owner, "counter_staff")
    queue = "/api/v1/queue"

    def create(path: str, payload: dict) -> dict:
        response = c.post(path, headers=owner | {"Idempotency-Key": uuid4().hex}, json=payload)
        assert response.status_code == 201, response.text
        return response.json()

    west_service = create("/api/v1/services", {"name": "West service", "duration_min": 30, "capacity": 1})
    west_provider = create("/api/v1/schedule/professionals", {"name": "West provider", "specialty": "Synthetic"})
    west = {"service_id": west_service["id"], "professional_id": west_provider["id"]}
    operator_id = next(row["user_id"] for row in c.get(queue + "/counter-staff", headers=owner).json()
                       if row["role"] == "counter_staff")
    lanes, counters = [], []
    for name, fields in (("East", ids), ("West", west)):
        counter = create(queue + "/counters", {"name": name, "service_id": fields["service_id"]})
        assert c.put(f"{queue}/counters/{counter['id']}/assignments/{operator_id}", headers=owner,
                     json={"assigned": True}).status_code == 200
        counters.append(counter["id"])
        session = create(queue + "/sessions", {"service_id": fields["service_id"]})
        lanes.append(f"{queue}/sessions/{session['id']}")

    def reserve(fields: dict, offset: int) -> str:
        reply = create("/api/v1/schedule/slots", fields | {
            "allocation": "walk_in", "published": False, "buffer_min": 0,
            "starts_at": (now + timedelta(minutes=offset)).isoformat(),
        })
        return reply["id"]

    east_reserves = [reserve(ids, offset) for offset in (20, 60)]
    west_reserve = reserve(west, 20)
    east_tokens = [create(lanes[0] + "/tokens", {}) for _ in range(2)]
    west_token = create(lanes[1] + "/tokens", {})

    def command(lane: int, token: dict, slot: str, key: str):
        return c.post(lanes[lane] + "/call-next", headers=operator | {"Idempotency-Key": key},
                      json={"counter_id": counters[lane], "slot_id": slot,
                            "expected_token_id": token["id"], "expected_version": token["version"]})

    east_key, next_key, west_key = (uuid4().hex for _ in range(3))
    original = command(0, east_tokens[0], east_reserves[0], east_key)
    assert original.status_code == 201, original.text
    booking_url = f"/api/v1/schedule/reception-bookings/{original.json()['id']}"
    active = original.json()
    if already_serving:
        class Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                return (now + timedelta(minutes=21)).astimezone(tz)

        with monkeypatch.context() as scoped:
            scoped.setattr(schedule_api, "datetime", Clock)
            started = c.patch(booking_url, headers=operator,
                              json={"action": "start", "expected_version": active["version"]})
        assert started.status_code == 200 and started.json()["status"] == "serving", started.text
        active = started.json()

    paused = c.patch(lanes[0], headers=owner, json={"action": "pause", "expected_version": 1})
    assert paused.status_code == 200, paused.text
    east_options = c.get(lanes[0] + "/dispatch-options", headers=operator)
    assert east_options.status_code == 200
    assert east_options.json()["counters"] == east_options.json()["slots"] == []
    replay = command(0, east_tokens[0], east_reserves[0], east_key)
    assert replay.status_code == 201 and replay.json() == original.json()
    rejected = command(0, east_tokens[1], east_reserves[1], next_key)
    assert (rejected.status_code, rejected.json()["code"]) == (409, "QUEUE_NOT_DISPATCHABLE")
    western = command(1, west_token, west_reserve, west_key)
    assert western.status_code == 201, western.text
    assert western.json()["token_number"] == west_token["token_number"]
    assert c.get(lanes[0] + "/tokens", headers=owner).json() == [east_tokens[1]]

    assigned = c.get(queue + "/my-counters", headers=operator)
    assert assigned.status_code == 200
    east_station = next(row for row in assigned.json() if row["id"] == counters[0])
    west_station = next(row for row in assigned.json() if row["id"] == counters[1])
    assert east_station["session_status"] == "paused"
    assert east_station["next_token"]["id"] == east_tokens[1]["id"]
    east_active = east_station["active"]
    assert east_active["id"] == active["id"]
    assert east_active["number"] == east_tokens[0]["token_number"]
    assert east_active["version"] == active["version"]
    assert east_active["status"] == active["status"]

    end = c.patch(booking_url, headers=operator,
                  json={"action": action, "expected_version": active["version"]})
    assert end.status_code == 200 and end.json()["status"] == terminal, end.text
    assert end.json()["token_number"] == east_tokens[0]["token_number"]
    assert c.get(lanes[0] + "/tokens", headers=owner).json() == [east_tokens[1]]
    final_stations = {row["id"]: row for row in c.get(queue + "/my-counters", headers=operator).json()}
    assert final_stations[counters[0]] == east_station | {"active": None}
    assert final_stations[counters[1]] == west_station
    still_paused = command(0, east_tokens[1], east_reserves[1], next_key)
    assert (still_paused.status_code, still_paused.json()["code"]) == (409, "QUEUE_NOT_DISPATCHABLE")
    resumed = c.patch(lanes[0], headers=owner, json={"action": "resume", "expected_version": paused.json()["version"]})
    assert resumed.status_code == 200, resumed.text
    next_call = command(0, east_tokens[1], east_reserves[1], next_key)
    assert next_call.status_code == 201 and next_call.json()["token_number"] == east_tokens[1]["token_number"]
    assert command(1, west_token, west_reserve, west_key).json() == western.json()


@pytest.mark.parametrize("cancel_next", [False, True], ids=["completion-only", "concurrent-waiting-cancel"])
def test_two_staff_completing_one_visit_release_counter_once(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch, cancel_next: bool,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    operators = [_member(c, owner, "counter_staff") for _ in range(2)]
    queue = "/api/v1/queue"

    def create(path: str, payload: dict, headers: dict = owner) -> dict:
        reply = c.post(path, headers=headers | {"Idempotency-Key": uuid4().hex}, json=payload)
        assert reply.status_code == 201, reply.text
        return reply.json()

    counter = create(f"{queue}/counters", {"name": "Shared reception", "service_id": ids["service_id"]})
    staff = c.get(f"{queue}/counter-staff", headers=owner).json()
    assignees = [person["user_id"] for person in staff if person["role"] == "counter_staff"]
    assert len(assignees) == 2
    for staff_id in assignees:
        assignment = c.put(f"{queue}/counters/{counter['id']}/assignments/{staff_id}",
                           headers=owner, json={"assigned": True})
        assert assignment.status_code == 200, assignment.text

    lane = create(f"{queue}/sessions", {"service_id": ids["service_id"]})
    lane_path = f"{queue}/sessions/{lane['id']}"
    first, second = [create(f"{lane_path}/tokens", {}) for _ in range(2)]
    next_ticket = create(f"{lane_path}/tokens", {}) if cancel_next else second
    if cancel_next:
        receptionist = _member(c, owner, "receptionist")
    slots = [create("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=minutes)).isoformat(),
        "buffer_min": 0,
        "allocation": allocation,
        "published": allocation == "appointment",
    }) for minutes, allocation in ((20, "walk_in"), (65, "walk_in"), (110, "appointment"))]
    customer = login(c)
    booked = create("/api/v1/schedule/bookings", {"slot_id": slots[2]["id"]}, customer)

    def call(token: dict, slot: dict) -> dict:
        return create(f"{lane_path}/call-next", {
            "counter_id": counter["id"], "slot_id": slot["id"], "expected_token_id": token["id"],
            "expected_version": token["version"],
        }, operators[0])

    called = call(first, slots[0])
    visit = f"/api/v1/schedule/reception-bookings/{called['id']}"

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return (now + timedelta(minutes=21)).astimezone(tz)

    with monkeypatch.context() as scoped:
        scoped.setattr(schedule_api, "datetime", Clock)
        started = c.patch(visit, headers=operators[0], json={"action": "start", "expected_version": called["version"]})
        assert started.status_code == 200 and started.json()["status"] == "serving", started.text
        payload = {"action": "complete", "expected_version": started.json()["version"]}

        def complete(headers: dict):
            return c.patch(visit, headers=headers, json=payload)

        if cancel_next:
            from threading import Barrier

            gate = Barrier(3, timeout=8)

            def finish(headers: dict):
                gate.wait()
                return complete(headers)

            def cancel_waiting():
                gate.wait()
                return c.patch(f"{lane_path}/tokens/{second['id']}/cancel", headers=receptionist,
                               json={"expected_version": second["version"]})

            with ThreadPoolExecutor(max_workers=3) as pool:
                finishing = [pool.submit(finish, actor) for actor in operators]
                cancellation = pool.submit(cancel_waiting)
                done = [task.result(timeout=20) for task in finishing]
                cancelled = cancellation.result(timeout=20)
            assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled", cancelled.text
            assert cancelled.json()["token_number"] == second["token_number"]
            assert c.get(f"{lane_path}/dispatch-options", headers=operators[0]).status_code == 200
            [idle] = c.get(f"{queue}/my-counters", headers=operators[0]).json()
            assert idle["active"] is None
        else:
            with ThreadPoolExecutor(max_workers=2) as pool:
                done = list(pool.map(complete, operators))

    assert sorted(response.status_code for response in done) == [200, 409]
    receipt = next(response.json() for response in done if response.status_code == 200)
    assert (receipt["id"], receipt["token_number"], receipt["status"], receipt["version"]) == (
        called["id"], first["token_number"], "completed", started.json()["version"] + 1,
    )
    assert next(response.json()["code"] for response in done if response.status_code == 409) == "STALE_VERSION"
    assert c.get(f"{lane_path}/tokens", headers=owner).json() == [next_ticket]
    next_visit = call(next_ticket, slots[1])
    assert (next_visit["counter_id"], next_visit["token_number"]) == (counter["id"], next_ticket["token_number"])
    assert next_visit["slot"]["id"] == slots[1]["id"]
    for operator in operators:
        [station] = c.get(f"{queue}/my-counters", headers=operator).json()
        assert station["active"]["id"] == next_visit["id"]
    [preserved] = c.get("/api/v1/schedule/bookings", headers=customer).json()
    assert (preserved["id"], preserved["status"], preserved["slot"]["id"]) == (
        booked["id"], "confirmed", slots[2]["id"],
    )


def test_parallel_services_each_call_their_own_head_and_preserve_an_appointment(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, east = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    customer = login(c)
    queue = "/api/v1/queue"

    def create(path: str, payload: dict, actor: dict = owner) -> dict:
        result = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=payload)
        assert result.status_code == 201, result.text
        return result.json()

    west = {
        "service_id": create("/api/v1/services", {"name": "West service", "duration_min": 30, "capacity": 1})["id"],
        "professional_id": create("/api/v1/schedule/professionals", {
            "name": "West professional", "specialty": "Synthetic",
        })["id"],
    }
    owner_id = next(row["user_id"] for row in c.get(queue + "/counter-staff", headers=owner).json()
                    if row["role"] == "owner")
    calls = []
    for name, fields in (("East", east), ("West", west)):
        lane = create(queue + "/sessions", {"service_id": fields["service_id"]})
        path = f"{queue}/sessions/{lane['id']}"
        station = create(queue + "/counters", {"name": name, "service_id": fields["service_id"]})
        assigned = c.put(f"{queue}/counters/{station['id']}/assignments/{owner_id}",
                         headers=owner, json={"assigned": True})
        assert assigned.status_code == 200, assigned.text
        head, follower = [create(path + "/tokens", {}) for _ in range(2)]
        reserve = create("/api/v1/schedule/slots", fields | {
            "starts_at": (now + timedelta(minutes=20)).isoformat(),
            "buffer_min": 0, "allocation": "walk_in", "published": False,
        })
        calls.append((path, station, head, follower, reserve))

    protected = create("/api/v1/schedule/slots", east | {
        "starts_at": (now + timedelta(minutes=65)).isoformat(), "buffer_min": 0, "published": True,
    })
    appointment = create("/api/v1/schedule/bookings", {"slot_id": protected["id"]}, customer)

    def dispatch(index: int) -> dict:
        path, station, head, _, reserve = calls[index]
        return create(path + "/call-next", {
            "counter_id": station["id"], "slot_id": reserve["id"],
            "expected_token_id": head["id"], "expected_version": head["version"],
        })

    with ThreadPoolExecutor(max_workers=2) as pool:
        receipts = list(pool.map(dispatch, range(2)))

    assert len({receipt["id"] for receipt in receipts}) == 2
    assert len({receipt["token_number"] for receipt in receipts}) == 2
    for (path, station, head, follower, reserve), receipt in zip(calls, receipts, strict=True):
        assert (receipt["counter_id"], receipt["slot"]["id"], receipt["token_number"]) == (
            station["id"], reserve["id"], head["token_number"],
        )
        assert c.get(path + "/tokens", headers=owner).json() == [follower]
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == [appointment]


@pytest.mark.parametrize("use_backup", [False, True], ids=["restore-original", "choose-backup"])
def test_restored_walk_in_equipment_reopens_exact_reserve_without_calling_queue(
    schedule_client: TestClient, use_backup: bool,
) -> None:
    from test_locations import _branch, _resource

    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    customer = login(c)
    queue = "/api/v1/queue"
    schedule = "/api/v1/schedule"

    def create(path: str, payload: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=payload)
        assert response.status_code == 201, response.text
        return response.json()

    branch = _branch(c, owner, "Synthetic recovery branch")
    equipment = _resource(c, owner, branch["id"], "Synthetic walk-in chair")
    counter = create(queue + "/counters", {"name": "Return-to-service desk", "service_id": ids["service_id"]})
    people = c.get(queue + "/counter-staff", headers=owner).json()
    owner_id = next(person["user_id"] for person in people if person["role"] == "owner")
    assigned = c.put(f"{queue}/counters/{counter['id']}/assignments/{owner_id}", headers=owner,
                     json={"assigned": True})
    assert assigned.status_code == 200, assigned.text
    lane = create(queue + "/sessions", {"service_id": ids["service_id"]})
    path = f"{queue}/sessions/{lane['id']}"
    first, second = [create(path + "/tokens", {}) for _ in range(2)]
    reserve = create(schedule + "/slots", ids | {
        "starts_at": (now + timedelta(minutes=20)).isoformat(), "allocation": "walk_in",
        "buffer_min": 0, "branch_id": branch["id"], "resource_id": equipment["id"],
    })
    planned = create(schedule + "/slots", ids | {
        "starts_at": (now + timedelta(minutes=60)).isoformat(), "published": True, "buffer_min": 0,
    })
    confirmed = create(schedule + "/bookings", {"slot_id": planned["id"]}, customer)

    backup_slots = []
    if use_backup:
        backup_equipment = _resource(c, owner, branch["id"], "Independent backup chair")
        backup = create(schedule + "/slots", ids | {
            "starts_at": (now + timedelta(minutes=105)).isoformat(), "allocation": "walk_in",
            "buffer_min": 0, "branch_id": branch["id"], "resource_id": backup_equipment["id"],
        })
        backup_slots.append(backup["id"])

    def eligible() -> list[str]:
        response = c.get(path + "/dispatch-options", headers=owner)
        assert response.status_code == 200, response.text
        return [slot["id"] for slot in response.json()["slots"]]

    assert eligible() == [reserve["id"], *backup_slots]
    equipment_path = f"/api/v1/resources/{equipment['id']}"
    archived = c.patch(equipment_path, headers=owner, json={"expected_version": 1, "active": False})
    assert archived.status_code == 200, archived.text
    assert eligible() == backup_slots
    call = path + "/call-next"
    headers = owner | {"Idempotency-Key": uuid4().hex}
    request = {"counter_id": counter["id"], "slot_id": reserve["id"],
               "expected_token_id": first["id"], "expected_version": first["version"]}
    blocked = c.post(call, headers=headers, json=request)
    assert blocked.status_code == 409 and blocked.json()["code"] == "SLOT_UNAVAILABLE", blocked.text
    assert c.get(path + "/tokens", headers=owner).json() == [first, second]
    assert c.get(schedule + "/bookings", headers=customer).json() == [confirmed]

    if use_backup:
        request = request | {"slot_id": backup_slots[0]}
        fallback = c.post(call, headers=headers, json=request)
        assert fallback.status_code == 201, fallback.text
        receipt = fallback.json()
        assert (receipt["slot"]["id"], receipt["token_number"]) == (backup_slots[0], first["token_number"])
        restored = c.patch(equipment_path, headers=owner, json={"expected_version": 2, "active": True})
        assert restored.status_code == 200, restored.text
        [station] = c.get(queue + "/my-counters", headers=owner).json()
        assert (station["active"]["id"], station["active"]["version"]) == (receipt["id"], receipt["version"])
        assert c.get(path + "/tokens", headers=owner).json() == [second]
        busy = c.post(call, headers=owner | {"Idempotency-Key": uuid4().hex}, json={
            "counter_id": counter["id"], "slot_id": reserve["id"],
            "expected_token_id": second["id"], "expected_version": second["version"],
        })
        assert (busy.status_code, busy.json()["code"]) == (409, "COUNTER_BUSY"), busy.text
        replay = c.post(call, headers=headers, json=request)
        assert replay.status_code == 201 and replay.json() == receipt
        assert c.get(schedule + "/bookings", headers=customer).json() == [confirmed]
        return

    restored = c.patch(equipment_path, headers=owner, json={"expected_version": 2, "active": True})
    assert restored.status_code == 200, restored.text
    assert eligible() == [reserve["id"]]
    assert c.get(path + "/tokens", headers=owner).json() == [first, second]
    called = c.post(call, headers=headers, json=request)
    assert called.status_code == 201, called.text
    receipt = called.json()
    assert (receipt["slot"]["id"], receipt["token_number"]) == (reserve["id"], first["token_number"])
    replay = c.post(call, headers=headers, json=request)
    assert replay.status_code == 201 and replay.json() == receipt
    assert c.get(path + "/tokens", headers=owner).json() == [second]
    assert c.get(schedule + "/bookings", headers=customer).json() == [confirmed]


@pytest.mark.parametrize("handoff", ["open-lane", "paused-lane", "temporarily-unassigned"])
def test_staff_handoff_keeps_serving_visit_and_next_fifo_ticket(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch, handoff: str,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    customer = login(c)
    queue = "/api/v1/queue"
    schedule = "/api/v1/schedule"
    outgoing = _member(c, owner, "counter_staff")

    def staff_ids() -> set[str]:
        response = c.get(queue + "/counter-staff", headers=owner)
        assert response.status_code == 200, response.text
        return {person["user_id"] for person in response.json() if person["role"] == "counter_staff"}

    [outgoing_id] = staff_ids()
    incoming = _member(c, owner, "counter_staff")
    [incoming_id] = staff_ids() - {outgoing_id}

    def create(path: str, payload: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=payload)
        assert response.status_code == 201, response.text
        return response.json()

    counter = create(queue + "/counters", {"name": "Shift-change desk", "service_id": ids["service_id"]})
    assignments = f"{queue}/counters/{counter['id']}/assignments"

    def assign(member_id: str, assigned: bool) -> None:
        reply = c.put(f"{assignments}/{member_id}", headers=owner, json={"assigned": assigned})
        assert reply.status_code == 200, reply.text

    assign(outgoing_id, True)
    lane = create(queue + "/sessions", {"service_id": ids["service_id"]})
    lane_path = f"{queue}/sessions/{lane['id']}"
    waiting = lane_path + "/tokens"
    first, second, third = [create(waiting, {}) for _ in range(3)]
    reserves = [create(schedule + "/slots", ids | {
        "starts_at": (now + timedelta(minutes=minutes)).isoformat(),
        "allocation": allocation, "published": allocation == "appointment", "buffer_min": 0,
    })["id"] for minutes, allocation in ((20, "walk_in"), (65, "walk_in"), (110, "appointment"))]
    kept = create(schedule + "/bookings", {"slot_id": reserves[2]}, customer)

    def call(token: dict, slot_id: str, actor: dict) -> dict:
        return create(f"{queue}/sessions/{lane['id']}/call-next", {
            "counter_id": counter["id"], "slot_id": slot_id,
            "expected_token_id": token["id"], "expected_version": token["version"],
        }, actor)

    called = call(first, reserves[0], outgoing)
    booking_path = f"{schedule}/reception-bookings/{called['id']}"

    class Clock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    Clock.stamp = now + timedelta(minutes=21)
    with monkeypatch.context() as scoped:
        scoped.setattr(schedule_api, "datetime", Clock)
        started = c.patch(booking_path, headers=outgoing,
                          json={"action": "start", "expected_version": called["version"]})
        assert started.status_code == 200 and started.json()["status"] == "serving", started.text
        serving = started.json()
        if handoff == "paused-lane":
            paused = c.patch(lane_path, headers=owner, json={
                "action": "pause", "expected_version": lane["version"],
            })
            assert paused.status_code == 200 and paused.json()["status"] == "paused", paused.text
        if handoff == "temporarily-unassigned":
            # Removing the final assignment is not a visit transition.
            assign(outgoing_id, False)
            assert c.get(queue + "/my-counters", headers=outgoing).json() == []
            assert c.get(queue + "/my-counters", headers=incoming).json() == []
            staff_visits = c.get(schedule + "/reception-bookings", headers=owner)
            assert staff_visits.status_code == 200, staff_visits.text
            current = next(row for row in staff_visits.json() if row["id"] == serving["id"])
            assert (current["status"], current["version"], current["token_number"], current["counter_id"]) == (
                "serving", serving["version"], first["token_number"], counter["id"],
            )
            assert c.get(waiting, headers=owner).json() == [second, third]
            assign(incoming_id, True)
        else:
            assign(incoming_id, True)
            assign(outgoing_id, False)
        [station] = c.get(queue + "/my-counters", headers=incoming).json()
        assert station["active"]["id"] == serving["id"] and station["active"]["status"] == "serving"
        assert station["active"]["version"] == serving["version"]
        assert c.get(waiting, headers=owner).json() == [second, third]
        Clock.stamp = now + timedelta(minutes=45)
        completed = c.patch(booking_path, headers=incoming,
                            json={"action": "complete", "expected_version": serving["version"]})
        assert completed.status_code == 200 and completed.json()["status"] == "completed", completed.text
        assert completed.json()["token_number"] == first["token_number"]
        assert completed.json()["version"] == serving["version"] + 1
        [station] = c.get(queue + "/my-counters", headers=incoming).json()
        assert station["active"] is None

    if handoff == "paused-lane":
        # Shift handoff and completion don't implicitly resume a paused lane
        # or allow the new operator to call past its unchanged FIFO head.
        dispatch = lane_path + "/call-next"
        next_call = {"counter_id": counter["id"], "slot_id": reserves[1],
                     "expected_token_id": second["id"], "expected_version": second["version"]}
        blocked = c.post(dispatch, headers=incoming | {"Idempotency-Key": uuid4().hex}, json=next_call)
        assert (blocked.status_code, blocked.json()["code"]) == (409, "QUEUE_NOT_DISPATCHABLE"), blocked.text
        assert c.get(waiting, headers=owner).json() == [second, third]
        resumed = c.patch(lane_path, headers=owner, json={
            "action": "resume", "expected_version": paused.json()["version"],
        })
        assert resumed.status_code == 200 and resumed.json()["status"] == "open", resumed.text
        [station] = c.get(queue + "/my-counters", headers=incoming).json()
        assert station["active"] is None
        assert c.get(waiting, headers=owner).json() == [second, third]
        out_of_order = c.post(dispatch, headers=incoming | {"Idempotency-Key": uuid4().hex},
                              json=next_call | {"expected_token_id": third["id"], "expected_version": third["version"]})
        assert (out_of_order.status_code, out_of_order.json()["code"]) == (409, "QUEUE_CHANGED"), out_of_order.text
    next_visit = call(second, reserves[1], incoming)
    assert next_visit["token_number"] == second["token_number"] and next_visit["counter_id"] == counter["id"]
    assert c.get(waiting, headers=owner).json() == [third]
    assert c.get(schedule + "/bookings", headers=customer).json() == [kept]
