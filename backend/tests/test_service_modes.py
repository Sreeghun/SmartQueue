"""Service mode readiness and authorized, serialized transitions in PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from test_schedule_api import schedule_client as booking_fixture, setup

schedule_client = booking_fixture
QUEUE = "/api/v1/queue"


def _member(c: TestClient, owner: dict[str, str], role: str) -> dict[str, str]:
    identity = {"channel": "email", "identifier": f"qa+{uuid4().hex}@example.com"}
    invitation = c.post("/api/v1/staff/invitations", headers=owner, json=identity | {"role": role})
    assert invitation.status_code == 201, invitation.text
    challenge = c.post("/api/v1/auth/register", json=identity)
    assert challenge.status_code == 202, challenge.text
    verified = c.post("/api/v1/auth/verify-otp", json={"challenge_id": challenge.json()["challenge_id"],
                                                      "code": "640625"})
    assert verified.status_code == 200, verified.text
    headers = owner | {"Authorization": "Bearer " + verified.json()["access_token"]}
    accepted = c.post(f"/api/v1/account/invitations/{invitation.json()['id']}/accept", headers=headers)
    assert accepted.status_code == 200, accepted.text
    return headers


def test_mode_permissions_and_staff_finish_active_lane(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    other, _ = setup(c)
    manager = _member(c, owner, "manager")
    mode_path = "/api/v1/services/" + ids["service_id"] + "/mode"
    payload = {"mode": "appointment_only", "expected_version": 1}
    assert c.patch(mode_path, json=payload).status_code == 401
    assert c.patch(mode_path, headers=other, json=payload).status_code == 404
    assert c.patch(mode_path, headers=manager, json=payload).status_code == 403
    assert c.patch(mode_path, headers=owner, json=payload | {"unexpected": "invalid"}).status_code == 422
    listed = c.get("/api/v1/services", headers=owner).json()["items"][0]
    assert listed["mode"] == "hybrid" and listed["mode_version"] == 1
    unchanged = c.patch(mode_path, headers=owner, json=payload | {"mode": "hybrid"})
    assert unchanged.status_code == 200 and unchanged.json() == listed

    lane = c.post(QUEUE + "/sessions", headers=owner, json={"service_id": ids["service_id"]})
    assert lane.status_code == 201, lane.text
    lane_path = QUEUE + "/sessions/" + lane.json()["id"]
    open_kiosk = c.post(lane_path + "/kiosk", headers=owner)
    assert open_kiosk.status_code == 200, open_kiosk.text
    kiosk_header = {"Authorization": "Kiosk " + open_kiosk.json()["kiosk_key"]}
    locked = c.patch(mode_path, headers=owner, json=payload)
    assert locked.status_code == 409 and locked.json()["code"] == "QUEUE_SESSION_EXISTS"
    paused = c.patch(lane_path, headers=owner, json={"action": "pause", "expected_version": 1})
    assert paused.status_code == 200, paused.text
    assert c.patch(mode_path, headers=owner, json=payload).json()["code"] == "QUEUE_SESSION_EXISTS"
    closed = c.patch(lane_path, headers=owner, json={"action": "close", "expected_version": 2})
    assert closed.status_code == 200, closed.text
    with ThreadPoolExecutor(max_workers=2) as pool:
        rs = list(pool.map(lambda _: c.patch(mode_path, headers=owner, json=payload), range(2)))
    assert sorted(r.status_code for r in rs) == [200, 409]
    assert next(r for r in rs if r.status_code == 409).json()["code"] == "STALE_VERSION"
    updated = next(r for r in rs if r.status_code == 200).json()
    assert updated == listed | {"mode": "appointment_only", "mode_version": 2}
    disabled = c.post(QUEUE + "/sessions", headers=owner, json={"service_id": ids["service_id"]})
    assert disabled.status_code == 409 and disabled.json()["code"] == "SERVICE_MODE_CONFLICT"
    assert c.get("/api/v1/kiosk", headers=kiosk_header).status_code == 404
    assert c.post(lane_path + "/kiosk", headers=owner).json()["code"] == "SERVICE_MODE_CONFLICT"
    history = c.get("/api/v1/staff/audit", headers=owner).json()
    assert sum(row["action"] == "service_mode_changed" for row in history) == 1


def test_queue_only_needs_same_service_unoccupied_reserve_and_staffed_counter(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 16 else "Pacific/Honolulu")
    other, other_ids = setup(c)
    mode_path = "/api/v1/services/" + ids["service_id"] + "/mode"
    payload = {"mode": "queue_only", "expected_version": 1}

    def create_slot(headers: dict, slot_ids: dict, hours: int, allocation: str) -> str:
        slot = c.post("/api/v1/schedule/slots", headers=headers, json=slot_ids | {
            "starts_at": (now + timedelta(hours=hours)).isoformat(),
            "allocation": allocation, "published": allocation == "appointment", "buffer_min": 0,
        })
        assert slot.status_code == 201, slot.text
        return slot.json()["id"]

    def attempt() -> str:
        r = c.patch(mode_path, headers=owner, json=payload)
        assert r.status_code == 409, r.text
        return r.json()["code"]

    create_slot(owner, ids, 2, "appointment")
    create_slot(other, other_ids, 4, "walk_in")
    assert attempt() == "QUEUE_MODE_NEEDS_RESERVE"
    slot_id = create_slot(owner, ids, 4, "walk_in")
    assert attempt() == "QUEUE_MODE_NEEDS_COUNTER"
    counter = c.post(QUEUE + "/counters", headers=owner, json={"name": "Desk", "service_id": ids["service_id"]})
    assert counter.status_code == 201, counter.text
    assert attempt() == "QUEUE_MODE_NEEDS_COUNTER"
    member = c.get("/api/v1/staff/members", headers=owner).json()[0]
    assigned = c.put(f"{QUEUE}/counters/{counter.json()['id']}/assignments/{member['user_id']}",
                     headers=owner, json={"assigned": True})
    assert assigned.status_code == 200, assigned.text
    opened = c.post(QUEUE + "/sessions", headers=owner, json={"service_id": ids["service_id"]})
    assert opened.status_code == 201, opened.text
    lane = QUEUE + "/sessions/" + opened.json()["id"]
    token = c.post(lane + "/tokens", headers=owner | {"Idempotency-Key": str(uuid4())})
    assert token.status_code == 201, token.text
    called = c.post(lane + "/call-next", headers=owner | {"Idempotency-Key": str(uuid4())}, json={
        "counter_id": counter.json()["id"], "slot_id": slot_id,
        "expected_token_id": token.json()["id"], "expected_version": token.json()["version"],
    })
    assert called.status_code == 201, called.text
    assert attempt() == "QUEUE_MODE_NEEDS_RESERVE"
    next_slot = create_slot(owner, ids, 5, "walk_in")
    waiting = c.post(lane + "/tokens", headers=owner | {"Idempotency-Key": str(uuid4())})
    assert waiting.status_code == 201, waiting.text
    accepted = c.patch(mode_path, headers=owner, json=payload)
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["mode"] == "queue_only" and accepted.json()["mode_version"] == 2
    kiosk = c.post(lane + "/kiosk", headers=owner)
    assert kiosk.status_code == 200, kiosk.text
    later = c.post(lane + "/tokens", headers=owner | {"Idempotency-Key": str(uuid4())})
    assert later.status_code == 201, later.text
    assert c.get(lane + "/tokens", headers=owner).json() == [waiting.json(), later.json()]

    # The first, already dispatched visitor can still be resolved after the mode changes.
    first_receipt = called.json()
    cancelled = c.patch(
        f"/api/v1/schedule/reception-bookings/{first_receipt['id']}", headers=owner,
        json={"action": "cancel", "expected_version": first_receipt["version"]},
    )
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled", cancelled.text
    command = {
        "counter_id": counter.json()["id"], "slot_id": next_slot,
        "expected_token_id": waiting.json()["id"], "expected_version": waiting.json()["version"],
    }
    wrong_order = c.post(lane + "/call-next", headers=owner | {"Idempotency-Key": str(uuid4())}, json=command | {
        "expected_token_id": later.json()["id"], "expected_version": later.json()["version"],
    })
    assert wrong_order.status_code == 409, wrong_order.text
    assert c.get(lane + "/tokens", headers=owner).json() == [waiting.json(), later.json()]
    dispatch = owner | {"Idempotency-Key": str(uuid4())}
    successor = c.post(lane + "/call-next", headers=dispatch, json=command)
    assert successor.status_code == 201, successor.text
    assert successor.json()["token_number"] == waiting.json()["token_number"]
    assert c.post(lane + "/call-next", headers=dispatch, json=command).json() == successor.json()
    assert c.get(lane + "/tokens", headers=owner).json() == [later.json()]


def test_walk_in_only_switch_preserves_reception_receipt_and_restores_manual_bookings(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    desk = _member(c, owner, "receptionist")
    schedule = "/api/v1/schedule"
    reception = schedule + "/reception-bookings"

    def create(path: str, payload: dict, actor: dict = owner) -> dict:
        result = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=payload)
        assert result.status_code == 201, result.text
        return result.json()

    def slot(offset: timedelta, allocation: str) -> str:
        return create(schedule + "/slots", ids | {
            "starts_at": (now + offset).isoformat(), "buffer_min": 0,
            "allocation": allocation, "published": allocation == "appointment",
        })["id"]

    original = slot(timedelta(days=2), "appointment")
    spare = slot(timedelta(days=2, hours=1), "appointment")
    reserve = slot(timedelta(minutes=20), "walk_in")
    preserved = create(reception, {"slot_id": original}, desk)
    counter = create(QUEUE + "/counters", {"name": "Reception change desk", "service_id": ids["service_id"]})
    people = c.get(QUEUE + "/counter-staff", headers=owner).json()
    owner_id = next(person["user_id"] for person in people if person["role"] == "owner")
    assigned = c.put(f"{QUEUE}/counters/{counter['id']}/assignments/{owner_id}", headers=owner,
                     json={"assigned": True})
    assert assigned.status_code == 200, assigned.text
    mode = f"/api/v1/services/{ids['service_id']}/mode"
    switched = c.patch(mode, headers=owner, json={"mode": "queue_only", "expected_version": 1})
    assert switched.status_code == 200, switched.text
    assert c.get(reception, headers=desk).json() == [preserved]

    retry_headers = desk | {"Idempotency-Key": uuid4().hex}
    new_appointment = {"slot_id": spare}
    refused = c.post(reception, headers=retry_headers, json=new_appointment)
    assert refused.status_code == 409 and refused.json()["code"] == "SERVICE_MODE_CONFLICT", refused.text
    assert c.get(reception, headers=desk).json() == [preserved]

    session = create(QUEUE + "/sessions", {"service_id": ids["service_id"]})
    lane = f"{QUEUE}/sessions/{session['id']}"
    token = create(f"{lane}/tokens", {})
    call = create(f"{lane}/call-next", {
        "counter_id": counter["id"], "slot_id": reserve,
        "expected_token_id": token["id"], "expected_version": token["version"],
    })
    assert call["token_number"] == token["token_number"] and call["slot"]["id"] == reserve

    reopened = c.patch(mode, headers=owner, json={"mode": "hybrid", "expected_version": 2})
    assert reopened.status_code == 200, reopened.text
    assert {row["id"]: row for row in c.get(reception, headers=desk).json()} == {
        item["id"]: item for item in (preserved, call)
    }
    accepted = c.post(reception, headers=retry_headers, json=new_appointment)
    assert accepted.status_code == 201, accepted.text
    receipt = accepted.json()
    assert receipt["slot"]["id"] == spare and receipt["status"] == "confirmed"
    replay = c.post(reception, headers=retry_headers, json=new_appointment)
    assert replay.status_code == 201 and replay.json() == receipt
    assert {row["id"]: row for row in c.get(reception, headers=desk).json()} == {
        item["id"]: item for item in (preserved, call, receipt)
    }


@pytest.mark.parametrize("close_active_lane", [False, True], ids=["no-lane", "close-own-lane-first"])
def test_appointment_only_keeps_live_waitlist_hold_and_neighboring_queue(
    schedule_client: TestClient, close_active_lane: bool,
) -> None:
    from test_appointment_offers import OFFERS, _issue, _join, _slot
    from test_schedule_api import login

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    desk = _member(c, owner, "receptionist")
    first, second = login(c), login(c)
    service = c.post("/api/v1/services", headers=owner, json={
        "name": "Adjacent hybrid service", "duration_min": 30, "capacity": 1,
    })
    assert service.status_code == 201, service.text
    neighbor = c.post(QUEUE + "/sessions", headers=owner, json={"service_id": service.json()["id"]})
    assert neighbor.status_code == 201, neighbor.text
    tokens = f"{QUEUE}/sessions/{neighbor.json()['id']}/tokens"

    def issue_token() -> dict:
        response = c.post(tokens, headers=desk | {"Idempotency-Key": uuid4().hex})
        assert response.status_code == 201, response.text
        return response.json()

    first_ticket = issue_token()
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0)
    original, next_slot = [_slot(c, owner, ids, start + timedelta(hours=i)) for i in range(2)]
    for customer in first, second:
        _join(c, customer, ids, start)
    issued = _issue(c, desk, original)
    assert issued.status_code == 201, issued.text
    hold = issued.json()
    mode = f"/api/v1/services/{ids['service_id']}/mode"
    if close_active_lane:
        opened = c.post(QUEUE + "/sessions", headers=owner, json={"service_id": ids["service_id"]})
        assert opened.status_code == 201, opened.text
        lane = opened.json()
        path = f"{QUEUE}/sessions/{lane['id']}"
        queued = c.post(path + "/tokens", headers=desk | {"Idempotency-Key": uuid4().hex})
        assert queued.status_code == 201, queued.text
        ticket = queued.json()
        transition = {"mode": "appointment_only", "expected_version": 1}
        blocked = c.patch(mode, headers=owner, json=transition)
        assert (blocked.status_code, blocked.json()["code"]) == (409, "QUEUE_SESSION_EXISTS"), blocked.text
        close = {"action": "close", "expected_version": lane["version"]}
        denied = c.patch(path, headers=owner, json=close)
        assert (denied.status_code, denied.json()["code"]) == (409, "QUEUE_HAS_WAITING_TOKENS"), denied.text
        cleared = c.patch(f"{path}/tokens/{ticket['id']}/cancel", headers=desk,
                          json={"expected_version": ticket["version"]})
        assert cleared.status_code == 200 and cleared.json()["status"] == "cancelled", cleared.text
        closed = c.patch(path, headers=owner, json=close)
        assert closed.status_code == 200 and closed.json()["status"] == "closed", closed.text
        assert c.get(tokens, headers=desk).json() == [first_ticket]
        assert c.get(OFFERS, headers=first).json() == {"items": [hold]}

    changed = c.patch(mode, headers=owner, json={"mode": "appointment_only", "expected_version": 1})
    assert changed.status_code == 200 and changed.json()["mode"] == "appointment_only", changed.text
    refuses_queue = c.post(QUEUE + "/sessions", headers=owner, json={"service_id": ids["service_id"]})
    assert refuses_queue.status_code == 409 and refuses_queue.json()["code"] == "SERVICE_MODE_CONFLICT", refuses_queue.text
    assert c.get(OFFERS, headers=first).json() == {"items": [hold]}
    assert c.get(OFFERS, headers=second).json() == {"items": []}
    bookings = "/api/v1/schedule/bookings"
    assert c.get(bookings, headers=first).json() == []

    second_ticket = issue_token()
    assert c.get(tokens, headers=desk).json() == [first_ticket, second_ticket]
    accepted = c.post(f"{OFFERS}/{hold['id']}/accept", headers=first | {"Idempotency-Key": uuid4().hex},
                      json={"expected_version": hold["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == original, accepted.text
    new = _issue(c, desk, next_slot)
    assert new.status_code == 201, new.text
    assert c.get(OFFERS, headers=second).json() == {"items": [new.json()]}
    assert c.get(bookings, headers=second).json() == []
    restored = c.patch(mode, headers=owner, json={"mode": "hybrid", "expected_version": 2})
    assert restored.status_code == 200 and restored.json()["mode"] == "hybrid", restored.text
    assert c.get(bookings, headers=first).json() == [accepted.json()]
    assert c.get(OFFERS, headers=second).json() == {"items": [new.json()]}
    assert c.get(tokens, headers=desk).json() == [first_ticket, second_ticket]


def test_business_midnight_mode_roundtrip_keeps_old_ticket_history_and_next_day_booking(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from zoneinfo import ZoneInfo

    from app import live_queue_api
    from test_appointment_offers import _slot
    from test_schedule_api import login

    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, fields = setup(c, timezone=zone.key)
    customer = login(c)
    bookings = "/api/v1/schedule/bookings"
    now = datetime.now(UTC)
    midnight = (now.astimezone(zone) + timedelta(days=2)).replace(hour=0, minute=0, second=0, microsecond=0)
    slot = _slot(c, owner, fields, midnight + timedelta(hours=9))
    booked = c.post(bookings, headers=customer | {"Idempotency-Key": uuid4().hex}, json={"slot_id": slot})
    assert booked.status_code == 201, booked.text

    class Clock(datetime):
        stamp = midnight - timedelta(minutes=1)

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    monkeypatch.setattr(live_queue_api, "datetime", Clock)
    sessions = QUEUE + "/sessions"
    service = {"service_id": fields["service_id"]}
    opened = c.post(sessions, headers=owner, json=service)
    assert opened.status_code == 201, opened.text
    lane = opened.json()
    assert lane["business_date"] == (midnight - timedelta(days=1)).date().isoformat()
    path = f"{sessions}/{lane['id']}"
    request = owner | {"Idempotency-Key": uuid4().hex}
    issued = c.post(path + "/tokens", headers=request)
    assert issued.status_code == 201, issued.text
    ticket = issued.json()

    Clock.stamp = midnight
    assert Clock.stamp.astimezone(UTC).date() == (midnight - timedelta(minutes=1)).astimezone(UTC).date()
    mode = f"/api/v1/services/{fields['service_id']}/mode"
    appointment_only = {"mode": "appointment_only", "expected_version": 1}
    blocked = c.patch(mode, headers=owner, json=appointment_only)
    assert (blocked.status_code, blocked.json()["code"]) == (409, "QUEUE_SESSION_EXISTS"), blocked.text
    previous_day = c.post(path + "/tokens", headers=owner | {"Idempotency-Key": uuid4().hex})
    assert (previous_day.status_code, previous_day.json()["code"]) == (409, "QUEUE_DAY_CHANGED"), previous_day.text
    [preserved] = c.get(path + "/tokens", headers=owner).json()
    assert {field: preserved[field] for field in ticket} == ticket

    cancelled = c.patch(f"{path}/tokens/{ticket['id']}/cancel", headers=owner,
                        json={"expected_version": ticket["version"]})
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled", cancelled.text
    closed = c.patch(path, headers=owner, json={"action": "close", "expected_version": lane["version"]})
    assert closed.status_code == 200 and closed.json()["status"] == "closed", closed.text
    assert c.patch(mode, headers=owner, json=appointment_only).status_code == 200
    disallowed = c.post(sessions, headers=owner, json=service)
    assert (disallowed.status_code, disallowed.json()["code"]) == (409, "SERVICE_MODE_CONFLICT"), disallowed.text
    assert c.patch(mode, headers=owner, json={"mode": "hybrid", "expected_version": 2}).status_code == 200
    assert c.get(sessions, headers=owner).json() == []

    new = c.post(sessions, headers=owner, json=service)
    assert new.status_code == 201 and new.json()["business_date"] == midnight.date().isoformat(), new.text
    assert new.json()["id"] != lane["id"]
    new_tokens = f"{sessions}/{new.json()['id']}/tokens"
    assert c.get(new_tokens, headers=owner).json() == []
    replay = c.post(path + "/tokens", headers=request)
    assert replay.status_code == 201 and replay.json() == cancelled.json(), replay.text
    assert c.get(new_tokens, headers=owner).json() == []
    fresh = c.post(new_tokens, headers=owner | {"Idempotency-Key": uuid4().hex})
    assert fresh.status_code == 201 and fresh.json()["status"] == "waiting", fresh.text
    assert fresh.json()["id"] != ticket["id"] and fresh.json()["token_number"] == ticket["token_number"] + 1
    assert c.get(bookings, headers=customer).json() == [booked.json()]


def test_walk_in_only_still_serves_preexisting_customer_appointment(schedule_client: TestClient, monkeypatch) -> None:
    from app import live_queue_api, schedule_api
    from test_schedule_api import login

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    desk = _member(c, owner, "receptionist")
    patient, other_patient = login(c), login(c)
    day = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    schedule = "/api/v1/schedule"

    def create(path: str, body: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=body)
        assert response.status_code == 201, response.text
        return response.json()

    def slot(offset: int, allocation: str) -> str:
        return create(schedule + "/slots", fields | {
            "starts_at": (day + timedelta(minutes=offset)).isoformat(), "allocation": allocation,
            "published": allocation == "appointment", "buffer_min": 0,
        })["id"]

    booked_slot, reserve, spare = (slot(0, "appointment"), slot(45, "walk_in"), slot(120, "appointment"))
    bookings = schedule + "/bookings"
    original = create(bookings, {"slot_id": booked_slot}, patient)
    counter = create(QUEUE + "/counters", {"name": "Service change desk", "service_id": fields["service_id"]})
    staff = c.get(QUEUE + "/counter-staff", headers=owner)
    assert staff.status_code == 200, staff.text
    owner_id = next(row["user_id"] for row in staff.json() if row["role"] == "owner")
    assert c.put(f"{QUEUE}/counters/{counter['id']}/assignments/{owner_id}",
                 headers=owner, json={"assigned": True}).status_code == 200
    mode = f"/api/v1/services/{fields['service_id']}/mode"
    changed = c.patch(mode, headers=owner, json={"mode": "queue_only", "expected_version": 1})
    assert changed.status_code == 200, changed.text
    new_headers = other_patient | {"Idempotency-Key": uuid4().hex}
    denied = c.post(bookings, headers=new_headers, json={"slot_id": spare})
    assert (denied.status_code, denied.json()["code"]) == (404, "RESOURCE_NOT_FOUND"), denied.text
    assert c.get(bookings, headers=patient).json() == [original]

    class Clock(datetime):
        stamp = day

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    for module in (schedule_api, live_queue_api):
        monkeypatch.setattr(module, "datetime", Clock)
    lane = create(QUEUE + "/sessions", {"service_id": fields["service_id"]})
    path = f"{QUEUE}/sessions/{lane['id']}"
    visitor = create(path + "/tokens", {})
    reception = f"{schedule}/reception-bookings/{original['id']}"
    current = original
    for action, status in (("check_in", "checked_in"), ("start", "serving"), ("complete", "completed")):
        if action == "complete":
            Clock.stamp += timedelta(minutes=30)
        update = c.patch(reception, headers=desk, json={"action": action, "expected_version": current["version"]})
        assert update.status_code == 200 and update.json()["status"] == status, update.text
        current = update.json()
        assert (current["id"], current["slot"]["id"], current["token_number"]) == (
            original["id"], booked_slot, original["token_number"],
        )
        [unchanged] = c.get(path + "/tokens", headers=owner).json()
        assert {field: unchanged[field] for field in visitor} == visitor

    called = create(path + "/call-next", {"slot_id": reserve, "counter_id": counter["id"],
                    "expected_token_id": visitor["id"], "expected_version": visitor["version"]})
    assert called["token_number"] == visitor["token_number"]
    assert c.patch(mode, headers=owner, json={"mode": "hybrid", "expected_version": 2}).status_code == 200
    new = c.post(bookings, headers=new_headers, json={"slot_id": spare})
    assert new.status_code == 201, new.text
    assert new.json()["token_number"] == visitor["token_number"] + 1
    [completed] = c.get(bookings, headers=patient).json()
    assert (completed["id"], completed["status"], completed["version"], completed["token_number"]) == (
        original["id"], "completed", current["version"], original["token_number"],
    )


def test_walk_in_only_requires_explicit_completion_before_appointment_only(schedule_client: TestClient, monkeypatch) -> None:
    from app import live_queue_api, schedule_api
    from test_schedule_api import login

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer = login(c)
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    schedule = "/api/v1/schedule"

    class Clock(datetime):
        stamp = start - timedelta(minutes=10)

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    for module in (live_queue_api, schedule_api):
        monkeypatch.setattr(module, "datetime", Clock)

    def create(path: str, body: dict) -> dict:
        response = c.post(path, headers=owner | {"Idempotency-Key": uuid4().hex}, json=body)
        assert response.status_code == 201, response.text
        return response.json()

    reserve, future = [create(schedule + "/slots", fields | {
        "starts_at": (start + timedelta(minutes=offset)).isoformat(), "allocation": allocation,
        "published": allocation == "appointment", "buffer_min": 0,
    }) for offset, allocation in ((0, "walk_in"), (90, "appointment"))]
    service = {"service_id": fields["service_id"]}
    counter = create(QUEUE + "/counters", service | {"name": "Mode transition desk"})
    staff = c.get(QUEUE + "/counter-staff", headers=owner)
    assert staff.status_code == 200, staff.text
    owner_id = next(row["user_id"] for row in staff.json() if row["role"] == "owner")
    assert c.put(f"{QUEUE}/counters/{counter['id']}/assignments/{owner_id}",
                 headers=owner, json={"assigned": True}).status_code == 200
    mode = f"/api/v1/services/{fields['service_id']}/mode"
    assert c.patch(mode, headers=owner, json={"mode": "queue_only", "expected_version": 1}).status_code == 200
    sessions = QUEUE + "/sessions"
    lane = create(sessions, service)
    path = f"{sessions}/{lane['id']}"
    ticket = create(path + "/tokens", {})
    called = create(path + "/call-next", {"counter_id": counter["id"], "slot_id": reserve["id"],
                    "expected_token_id": ticket["id"], "expected_version": ticket["version"]})
    Clock.stamp = start
    reception = f"{schedule}/reception-bookings/{called['id']}"
    serving = c.patch(reception, headers=owner, json={"action": "start", "expected_version": called["version"]})
    assert serving.status_code == 200 and serving.json()["status"] == "serving", serving.text

    request = {"mode": "appointment_only", "expected_version": 2}
    blocked = c.patch(mode, headers=owner, json=request)
    assert (blocked.status_code, blocked.json()["code"]) == (409, "QUEUE_SESSION_EXISTS"), blocked.text
    closure = {"action": "close", "expected_version": lane["version"]}
    blocked = c.patch(path, headers=owner, json=closure)
    assert (blocked.status_code, blocked.json()["code"]) == (409, "QUEUE_HAS_WAITING_TOKENS"), blocked.text
    bookings = schedule + "/bookings"
    headers = customer | {"Idempotency-Key": uuid4().hex}
    body = {"slot_id": future["id"]}
    assert c.post(bookings, headers=headers, json=body).status_code == 404

    Clock.stamp += timedelta(minutes=30)
    done = c.patch(reception, headers=owner, json={"action": "complete", "expected_version": serving.json()["version"]})
    assert done.status_code == 200 and done.json()["status"] == "completed", done.text
    assert done.json()["token_number"] == ticket["token_number"]
    assert c.patch(mode, headers=owner, json=request).json()["code"] == "QUEUE_SESSION_EXISTS"
    assert c.patch(path, headers=owner, json=closure).status_code == 200
    changed = c.patch(mode, headers=owner, json=request)
    assert changed.status_code == 200 and changed.json()["mode"] == "appointment_only", changed.text
    assert c.get(bookings, headers=customer).json() == []
    refused = c.post(sessions, headers=owner, json=service)
    assert (refused.status_code, refused.json()["code"]) == (409, "SERVICE_MODE_CONFLICT"), refused.text
    new = c.post(bookings, headers=headers, json=body)
    assert new.status_code == 201 and new.json()["token_number"] == ticket["token_number"] + 1, new.text
    assert c.post(bookings, headers=headers, json=body).json() == new.json()
    history = c.get(schedule + "/reception-bookings", headers=owner)
    assert history.status_code == 200, history.text
    by_id = {row["id"]: row for row in history.json()}
    assert set(by_id) == {called["id"], new.json()["id"]}
    old = by_id[called["id"]]
    assert (old["status"], old["version"], old["token_number"], old["slot"]["id"]) == (
        "completed", done.json()["version"], ticket["token_number"], reserve["id"],
    )


def test_restoring_hybrid_while_appointment_serves_requires_explicit_walk_in_dispatch(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import live_queue_api, schedule_api
    from test_schedule_api import login

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    patient, neighbor = login(c), login(c)
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    schedule = "/api/v1/schedule"
    bookings = schedule + "/bookings"
    sessions = QUEUE + "/sessions"

    class Clock(datetime):
        stamp = start - timedelta(minutes=10)

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    for module in (schedule_api, live_queue_api):
        monkeypatch.setattr(module, "datetime", Clock)

    def create(path: str, body: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=body)
        assert response.status_code == 201, response.text
        return response.json()

    original_slot, private_reserve, next_slot = [create(schedule + "/slots", fields | {
        "starts_at": (start + timedelta(minutes=offset)).isoformat(), "allocation": allocation,
        "published": allocation == "appointment", "buffer_min": 0,
    }) for offset, allocation in ((0, "appointment"), (45, "walk_in"), (90, "appointment"))]
    mode = f"/api/v1/services/{fields['service_id']}/mode"
    assert c.patch(mode, headers=owner, json={"mode": "appointment_only", "expected_version": 1}).status_code == 200
    service = {"service_id": fields["service_id"]}
    assert c.post(sessions, headers=owner, json=service).json()["code"] == "SERVICE_MODE_CONFLICT"
    reserved = create(bookings, {"slot_id": original_slot["id"]}, patient)
    kept = create(bookings, {"slot_id": next_slot["id"]}, neighbor)

    counter = create(QUEUE + "/counters", service | {"name": "Hybrid recovery desk"})
    staff = c.get(QUEUE + "/counter-staff", headers=owner)
    owner_id = next(row["user_id"] for row in staff.json() if row["role"] == "owner")
    assert c.put(f"{QUEUE}/counters/{counter['id']}/assignments/{owner_id}",
                 headers=owner, json={"assigned": True}).status_code == 200
    Clock.stamp = start
    path = f"{schedule}/reception-bookings/{reserved['id']}"
    checked = c.patch(path, headers=owner, json={"action": "check_in", "expected_version": reserved["version"]})
    assert checked.status_code == 200, checked.text
    serving = c.patch(path, headers=owner, json={"action": "start", "expected_version": checked.json()["version"]})
    assert serving.status_code == 200 and serving.json()["status"] == "serving", serving.text

    assert c.patch(mode, headers=owner, json={"mode": "hybrid", "expected_version": 2}).status_code == 200
    assert c.get(sessions, headers=owner).json() == []
    lane = create(sessions, service)
    lane_path = f"{sessions}/{lane['id']}"
    ticket = create(lane_path + "/tokens", {})
    [desk] = c.get(QUEUE + "/my-counters", headers=owner).json()
    assert desk["active"] is None
    called = create(lane_path + "/call-next", {
        "counter_id": counter["id"], "slot_id": private_reserve["id"],
        "expected_token_id": ticket["id"], "expected_version": ticket["version"],
    })
    assert called["token_number"] == ticket["token_number"] and called["slot"]["id"] == private_reserve["id"]
    [current] = c.get(bookings, headers=patient).json()
    assert (current["id"], current["status"], current["version"], current["token_number"]) == (
        reserved["id"], "serving", serving.json()["version"], reserved["token_number"],
    )
    assert c.get(bookings, headers=neighbor).json() == [kept]
