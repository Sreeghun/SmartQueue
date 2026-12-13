"""An explicit disruption block affects only new overlapping appointments."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, time, timedelta
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from test_appointment_offers import OFFERS, _issue, _join, _slot
from test_appointment_recovery import _booking, _branch, _resource
from test_schedule_api import login, schedule_client as schedule_fixture, setup
from test_schedule_disruptions import PATH, window
from test_service_modes import _member

schedule_client = schedule_fixture
SCHEDULE = "/api/v1/schedule"


@pytest.mark.parametrize("reason", ["branch_closure", "staff_absence", "equipment_failure"])
def test_only_opted_in_matching_appointments_are_blocked(schedule_client: TestClient, reason: str) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    foreign, foreign_ids = setup(c, timezone="UTC")
    booked_customer, new_customer = login(c), login(c)
    branch = _branch(c, owner, "First branch")
    other = _branch(c, owner, "Other branch")
    equipment = _resource(c, owner, branch["id"], "Offline equipment")
    professional = c.post(SCHEDULE + "/professionals", headers=owner, json={
        "name": "Alternate professional", "specialty": "Synthetic appointment",
    }).json()
    day = datetime.now(UTC).date() + timedelta(days=2)
    start = datetime.combine(day, time(10), UTC)
    target_ids = ids | {"branch_id": branch["id"], "resource_id": equipment["id"]}
    original = _slot(c, owner, target_ids, start)
    pending_slot = _slot(c, owner, target_ids, start + timedelta(hours=1))
    boundary = _slot(c, owner, target_ids, start + timedelta(hours=2))
    alternate_ids = ids | {"professional_id": professional["id"]}
    if reason == "staff_absence":
        alternate_ids |= {"professional_id": professional["id"], "branch_id": branch["id"]}
    elif reason == "branch_closure":
        alternate_ids |= {"branch_id": other["id"]}
    else:
        alternate_ids |= {"branch_id": branch["id"]}
    alternate = _slot(c, owner, alternate_ids, start + timedelta(minutes=45))
    foreign_slot = _slot(c, foreign, foreign_ids, start)
    walk_in = _slot(c, owner, target_ids, start + timedelta(minutes=30), published=False, allocation="walk_in")
    receipt = _booking(c, booked_customer, original)
    subject = {
        "branch_closure": {"branch_id": branch["id"]},
        "equipment_failure": {"branch_id": branch["id"], "resource_id": equipment["id"]},
        "staff_absence": {"professional_id": ids["professional_id"]},
    }[reason]
    fields = subject | {"cause": reason} | window(start, start + timedelta(hours=2))
    advisory, block = (f"{PATH}/{uuid4()}" for _ in range(2))

    def catalog(tenant: dict[str, str]) -> set[str]:
        items = c.get(SCHEDULE + "/catalog", params={"tenant_id": tenant["X-Tenant-ID"], "day": day}).json()
        return {item["id"] for item in items}

    assert c.put(advisory, headers=owner, json=fields).json()["blocks_appointments"] is False
    assert pending_slot in catalog(owner)
    malformed = fields | {"blocks_appointments": "true"}
    assert c.put(block, headers=owner, json=malformed).status_code == 422
    explicit = fields | {"blocks_appointments": True}
    created = c.put(block, headers=owner, json=explicit)
    assert created.status_code == 200, created.text
    assert created.json()["blocks_appointments"] is True
    assert c.put(block, headers=owner, json=fields).status_code == 409
    assert pending_slot not in catalog(owner)
    assert {alternate, boundary} <= catalog(owner)
    assert foreign_slot in catalog(foreign)
    staff_view = c.get(SCHEDULE + "/slots", headers=owner, params={"day": day}).json()
    statuses = {item["id"]: item["available"] for item in staff_view}
    assert statuses[pending_slot] is False and statuses[walk_in] is True

    def book(path: str, headers: dict[str, str]):
        return c.post(SCHEDULE + path, headers=headers | {"Idempotency-Key": uuid4().hex},
                      json={"slot_id": pending_slot})

    assert book("/bookings", new_customer).json()["code"] == "SLOT_UNAVAILABLE"
    assert book("/reception-bookings", owner).json()["code"] == "SLOT_UNAVAILABLE"
    after = c.get(SCHEDULE + "/bookings", headers=booked_customer).json()[0]
    assert after["id"] == str(receipt) and after["status"] == "confirmed" and after["slot"]["id"] == original
    assert c.put(block + "/resolve", headers=owner).status_code == 200
    assert pending_slot in catalog(owner)
    assert book("/bookings", new_customer).status_code == 201


def test_waitlist_offer_rechecks_block_on_acceptance(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    customer = login(c)
    start = datetime.combine(datetime.now(UTC).date() + timedelta(days=2), time(10), UTC)
    slot = _slot(c, owner, ids, start)
    second = _slot(c, owner, ids, start + timedelta(hours=1))
    _join(c, customer, ids, start)
    offer = _issue(c, owner, slot).json()
    url = f"{PATH}/{uuid4()}"
    body = {"cause": "staff_absence", "professional_id": ids["professional_id"], "blocks_appointments": True}
    assert c.put(url, headers=owner, json=body | window(start, start + timedelta(hours=2))).status_code == 200
    assert _issue(c, owner, second).json()["code"] == "SLOT_UNAVAILABLE"
    key = customer | {"Idempotency-Key": uuid4().hex}
    accept = f"{OFFERS}/{offer['id']}/accept"
    result = c.post(accept, headers=key, json={"expected_version": offer["version"]})
    assert result.status_code == 409 and result.json()["code"] == "SLOT_UNAVAILABLE"
    assert c.get(SCHEDULE + "/bookings", headers=customer).json() == []
    assert c.put(url + "/resolve", headers=owner).status_code == 200
    assert c.post(accept, headers=key, json={"expected_version": offer["version"]}).status_code == 201

def test_group_checkout_is_atomic_when_one_member_becomes_blocked(schedule_client: TestClient) -> None:
    from test_booking_groups import GROUPS, counts, items

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    customer = login(c)
    start = datetime.combine(datetime.now(UTC).date() + timedelta(days=2), time(10), UTC)
    first = _slot(c, owner, ids, start)
    second = _slot(c, owner, ids, start + timedelta(hours=1))
    payload = items(first, second)
    preview = c.post(GROUPS + "/preview", headers=customer, json=payload)
    assert preview.status_code == 200, preview.text
    url = f"{PATH}/{uuid4()}"
    block = window(start + timedelta(hours=1), start + timedelta(hours=2)) | {
        "cause": "staff_absence", "professional_id": ids["professional_id"], "blocks_appointments": True,
    }
    assert c.put(url, headers=owner, json=block).status_code == 200
    headers = customer | {"Idempotency-Key": uuid4().hex}
    refused = c.post(GROUPS, headers=headers, json=payload)
    assert refused.status_code == 409 and refused.json()["code"] == "SLOT_UNAVAILABLE"
    assert counts(c, owner) == (0, 0, 0)
    assert c.put(url + "/resolve", headers=owner).status_code == 200
    confirmed = c.post(GROUPS, headers=headers, json=payload)
    assert confirmed.status_code == 201, confirmed.text
    assert counts(c, owner) == (2, 1, 2)


def test_branch_closure_serializes_with_booking_without_stalling_other_counter(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    now = datetime.now(UTC).replace(second=0, microsecond=0)
    zone = "UTC" if now.hour < 20 else "Pacific/Honolulu"
    owner, ids = setup(c, timezone=zone)
    customer, contender = login(c), login(c)
    operator = _member(c, owner, "counter_staff")
    east, west = [_branch(c, owner, name) for name in ("East clinic", "West clinic")]
    east_station, west_station = [_resource(c, owner, branch["id"], "Treatment chair")
                                  for branch in (east, west)]

    def create(path: str, payload: dict) -> dict:
        result = c.post(path, headers=owner | {"Idempotency-Key": uuid4().hex}, json=payload)
        assert result.status_code == 201, result.text
        return result.json()

    backup = create(SCHEDULE + "/professionals", {"name": "West operator", "specialty": "Clinic"})
    east_ids = ids | {"branch_id": east["id"], "resource_id": east_station["id"]}
    west_ids = ids | {"branch_id": west["id"], "resource_id": west_station["id"],
                      "professional_id": backup["id"]}
    existing = _slot(c, owner, east_ids, now + timedelta(minutes=10))
    target_time = now + timedelta(minutes=45)
    target = _slot(c, owner, east_ids, target_time)
    reserve = _slot(c, owner, west_ids, target_time, published=False, allocation="walk_in")
    old_receipt = _booking(c, customer, existing)
    bookings = SCHEDULE + "/bookings"
    before = c.get(bookings, headers=customer).json()
    assert before[0]["id"] == str(old_receipt) and before[0]["status"] == "confirmed"

    root = "/api/v1/queue"
    counter = create(root + "/counters", {"name": "West reception", "service_id": ids["service_id"]})
    operator_id = next(row["user_id"] for row in c.get(root + "/counter-staff", headers=owner).json()
                       if row["role"] == "counter_staff")
    assignment = c.put(f"{root}/counters/{counter['id']}/assignments/{operator_id}", headers=owner,
                       json={"assigned": True})
    assert assignment.status_code == 200, assignment.text
    lane = create(root + "/sessions", {"service_id": ids["service_id"]})
    lane_path = f"{root}/sessions/{lane['id']}"
    ticket = create(lane_path + "/tokens", {})
    call = {"counter_id": counter["id"], "slot_id": reserve, "expected_token_id": ticket["id"],
            "expected_version": ticket["version"]}
    closure = f"{PATH}/{uuid4()}"
    closing = window(now, now + timedelta(hours=2)) | {
        "cause": "branch_closure", "branch_id": east["id"], "blocks_appointments": True,
    }
    booking_key = contender | {"Idempotency-Key": uuid4().hex}
    call_key = operator | {"Idempotency-Key": uuid4().hex}
    gate = Barrier(3, timeout=5)

    def close_branch():
        gate.wait()
        return c.put(closure, headers=owner, json=closing)

    def try_booking():
        gate.wait()
        return c.post(bookings, headers=booking_key, json={"slot_id": target})

    def dispatch_other_branch():
        gate.wait()
        return c.post(lane_path + "/call-next", headers=call_key, json=call)

    with ThreadPoolExecutor(max_workers=3) as pool:
        pending = [pool.submit(operation) for operation in (close_branch, try_booking, dispatch_other_branch)]
        closed, attempted, called = [job.result() for job in pending]
    assert closed.status_code == 200, closed.text
    assert called.status_code == 201, called.text
    assert called.json()["token_number"] == ticket["token_number"]
    assert called.json()["slot"]["id"] == reserve

    retry = c.post(bookings, headers=booking_key, json={"slot_id": target})
    if attempted.status_code == 201:  # Booking had the lock before the closure.
        assert retry.status_code == 201 and attempted.json()["id"] == retry.json()["id"]
        [new_booking] = c.get(bookings, headers=contender).json()
        assert (new_booking["id"], new_booking["status"]) == (attempted.json()["id"], "confirmed")
    else:  # Closure got the lock first.
        for result in (attempted, retry):
            assert (result.status_code, result.json()["code"]) == (409, "SLOT_UNAVAILABLE")
        assert c.get(bookings, headers=contender).json() == []
    assert c.get(bookings, headers=customer).json() == before
    assert c.get(lane_path + "/tokens", headers=owner).json() == []
    repeated_call = c.post(lane_path + "/call-next", headers=call_key, json=call)
    assert repeated_call.status_code == 201 and repeated_call.json()["id"] == called.json()["id"]


def test_staff_return_reopens_only_branches_without_an_independent_closure(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="Asia/Kolkata")
    retained, waiting = login(c), login(c)
    east = _branch(c, owner, "East consultation")
    west = _branch(c, owner, "West consultation")
    start = datetime.combine(datetime.now(UTC).date() + timedelta(days=3), time(7), UTC)
    day = start.date()
    east_ids = ids | {"branch_id": east["id"]}
    west_ids = ids | {"branch_id": west["id"]}
    booked_slot = _slot(c, owner, east_ids, start)
    east_slot = _slot(c, owner, east_ids, start + timedelta(hours=1))
    west_slot = _slot(c, owner, west_ids, start + timedelta(hours=2))
    booked_id = _booking(c, retained, booked_slot)
    bookings = SCHEDULE + "/bookings"
    existing = c.get(bookings, headers=retained).json()
    assert [row["id"] for row in existing] == [str(booked_id)]
    assert existing[0]["status"] == "confirmed"

    def catalog() -> set[str]:
        response = c.get(SCHEDULE + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": day})
        assert response.status_code == 200, response.text
        return {row["id"] for row in response.json()}

    def block(subject: dict[str, str]) -> str:
        url = f"{PATH}/{uuid4()}"
        response = c.put(url, headers=owner, json=subject | window(start, start + timedelta(hours=3)) | {
            "blocks_appointments": True,
        })
        assert response.status_code == 200, response.text
        return url

    assert {east_slot, west_slot} <= catalog()
    absence = block({"cause": "staff_absence", "professional_id": ids["professional_id"]})
    assert not {east_slot, west_slot} & catalog()
    closure = block({"cause": "branch_closure", "branch_id": east["id"]})
    assert c.put(absence + "/resolve", headers=owner).status_code == 200
    assert west_slot in catalog() and east_slot not in catalog()

    key = waiting | {"Idempotency-Key": uuid4().hex}
    payload = {"slot_id": east_slot}
    denied = c.post(bookings, headers=key, json=payload)
    assert (denied.status_code, denied.json()["code"]) == (409, "SLOT_UNAVAILABLE")
    assert c.get(bookings, headers=waiting).json() == []
    assert c.get(bookings, headers=retained).json() == existing
    assert c.put(closure + "/resolve", headers=owner).status_code == 200
    assert {east_slot, west_slot} <= catalog()
    assert c.get(bookings, headers=waiting).json() == []

    accepted = c.post(bookings, headers=key, json=payload)
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["slot"]["id"] == east_slot
    replay = c.post(bookings, headers=key, json=payload)
    assert replay.status_code == 201 and replay.json()["id"] == accepted.json()["id"]
    assert c.get(bookings, headers=retained).json() == existing


@pytest.mark.parametrize("overlap_us", [0, 1])
def test_equipment_outage_respects_buffer_end_and_independent_backup(
    schedule_client: TestClient, overlap_us: int,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    original_customer, primary_customer, backup_customer = (login(c) for _ in range(3))
    branch = _branch(c, owner, "Treatment clinic")
    primary = _resource(c, owner, branch["id"], "Primary treatment chair")
    backup = _resource(c, owner, branch["id"], "Backup treatment chair")
    professional = c.post(SCHEDULE + "/professionals", headers=owner, json={
        "name": "Backup professional", "specialty": "Synthetic appointment",
    })
    assert professional.status_code == 201, professional.text
    start = datetime.combine(datetime.now(UTC).date() + timedelta(days=2), time(10), UTC)
    target_ids = ids | {"branch_id": branch["id"], "resource_id": primary["id"]}
    prior = _slot(c, owner, target_ids, start - timedelta(hours=1))
    _booking(c, original_customer, prior)
    path = SCHEDULE + "/bookings"
    original = c.get(path, headers=original_customer).json()
    response = c.post(SCHEDULE + "/slots", headers=owner, json=target_ids | {
        "starts_at": start.isoformat(), "allocation": "appointment", "published": True, "buffer_min": 10,
    })
    assert response.status_code == 201, response.text
    target = response.json()["id"]
    alternate = _slot(c, owner, target_ids | {
        "resource_id": backup["id"], "professional_id": professional.json()["id"],
    }, start)
    end = start + timedelta(minutes=40)
    incident = f"{PATH}/{uuid4()}"
    closed = c.put(incident, headers=owner, json={
        "cause": "equipment_failure", "branch_id": branch["id"], "resource_id": primary["id"],
        "blocks_appointments": True,
    } | window(end - timedelta(microseconds=overlap_us), end + timedelta(hours=1)))
    assert closed.status_code == 200, closed.text

    catalog = c.get(SCHEDULE + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": start.date()})
    assert catalog.status_code == 200, catalog.text
    listed = {row["id"] for row in catalog.json()}
    assert alternate in listed and (target in listed) == (overlap_us == 0)

    headers = primary_customer | {"Idempotency-Key": uuid4().hex}
    payload = {"slot_id": target}
    attempted = c.post(path, headers=headers, json=payload)
    if overlap_us:
        assert (attempted.status_code, attempted.json()["code"]) == (409, "SLOT_UNAVAILABLE")
        assert c.get(path, headers=primary_customer).json() == []
    else:
        assert attempted.status_code == 201, attempted.text
        assert attempted.json()["slot"]["id"] == target
    backup_receipt = _booking(c, backup_customer, alternate)
    assert c.put(incident + "/resolve", headers=owner).status_code == 200
    if overlap_us:
        assert c.get(path, headers=primary_customer).json() == []
    retried = c.post(path, headers=headers, json=payload)
    assert retried.status_code == 201, retried.text
    if not overlap_us:
        assert retried.json()["id"] == attempted.json()["id"]
    assert retried.json()["slot"]["id"] == target
    assert [row["id"] for row in c.get(path, headers=primary_customer).json()] == [retried.json()["id"]]
    assert c.get(path, headers=original_customer).json() == original
    [restored_backup] = c.get(path, headers=backup_customer).json()
    assert (restored_backup["id"], restored_backup["status"], restored_backup["slot"]["id"]) == (
        str(backup_receipt), "confirmed", alternate,
    )


def test_closed_branch_offer_is_not_silently_replaced_with_another_location(
    schedule_client: TestClient,
) -> None:
    from test_appointment_offers import STAFF
    from test_customer_reschedule import book, key

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    manager = _member(c, owner, "manager")
    first, second, existing = [login(c) for _ in range(3)]
    east, west = [_branch(c, owner, label) for label in ("Synthetic East branch", "Synthetic West branch")]
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0)
    original_slot = _slot(c, owner, ids | {"branch_id": east["id"]}, start)
    alternate = _slot(c, owner, ids | {"branch_id": west["id"]}, start + timedelta(hours=1))
    retained_slot = _slot(c, owner, ids | {"branch_id": east["id"]}, start + timedelta(hours=2))
    retained = book(c, existing, retained_slot)
    for customer in (first, second):
        _join(c, customer, ids, start)
    original = _issue(c, manager, original_slot)
    assert original.status_code == 201, original.text
    old_hold = original.json()
    assert old_hold["branch_name"] == east["name"]

    incident = f"{PATH}/{uuid4()}"
    closed = c.put(incident, headers=manager, json=window(start, start + timedelta(minutes=45)) | {
        "cause": "branch_closure", "branch_id": east["id"], "blocks_appointments": True,
    })
    assert closed.status_code == 200, closed.text
    old_path = f"{OFFERS}/{old_hold['id']}/accept"
    rejected = c.post(old_path, headers=key(first), json={"expected_version": old_hold["version"]})
    assert rejected.status_code == 409 and rejected.json()["code"] == "SLOT_UNAVAILABLE", rejected.text
    assert c.get(OFFERS, headers=first).json() == {"items": [old_hold]}
    assert c.get(OFFERS, headers=second).json() == {"items": []}
    bookings = SCHEDULE + "/bookings"
    assert c.get(bookings, headers=first).json() == []
    public = c.get(SCHEDULE + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": start.date()})
    assert public.status_code == 200, public.text
    assert {row["id"] for row in public.json()} == {alternate}

    withdrawn = c.patch(f"{STAFF}/{old_hold['id']}/withdraw", headers=manager,
                        json={"expected_version": old_hold["version"]})
    assert withdrawn.status_code == 200 and withdrawn.json() == {"status": "revoked"}, withdrawn.text
    revoked = old_hold | {"status": "revoked", "version": old_hold["version"] + 1}
    replacement = _issue(c, manager, alternate)
    assert replacement.status_code == 201, replacement.text
    fresh = replacement.json()
    assert fresh["id"] != old_hold["id"] and fresh["branch_name"] == west["name"]
    assert c.get(OFFERS, headers=first).json() == {"items": [fresh, revoked]}
    assert c.get(OFFERS, headers=second).json() == {"items": []}
    assert c.get(bookings, headers=first).json() == []
    accepted = c.post(f"{OFFERS}/{fresh['id']}/accept", headers=key(first),
                      json={"expected_version": fresh["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == alternate, accepted.text

    assert c.put(incident + "/resolve", headers=manager).status_code == 200
    blocked_old = c.post(old_path, headers=key(first), json={"expected_version": revoked["version"]})
    assert blocked_old.status_code == 409 and blocked_old.json()["code"] == "OFFER_NOT_ACTIVE", blocked_old.text
    next_offer = _issue(c, manager, original_slot)
    assert next_offer.status_code == 201, next_offer.text
    assert c.get(OFFERS, headers=second).json() == {"items": [next_offer.json()]}
    assert c.get(bookings, headers=second).json() == []
    assert c.get(bookings, headers=first).json() == [accepted.json()]
    assert c.get(bookings, headers=existing).json() == [retained]


def test_staff_return_does_not_release_confirmed_slot_until_customer_cancels(schedule_client: TestClient) -> None:
    from test_appointment_offers import OFFERS, _issue, _join, _slot
    from test_slot_assignments import professional

    c = schedule_client
    owner, primary = setup(c, timezone="UTC")
    patient, independent, first, second = (login(c) for _ in range(4))
    alternate = primary | professional(c, owner, "Available relief doctor")
    schedule = "/api/v1/schedule"
    bookings = schedule + "/bookings"
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    target = _slot(c, owner, primary, start)
    other = _slot(c, owner, alternate, start)

    def reserve(actor: dict, slot_id: str) -> dict:
        response = c.post(bookings, headers=actor | {"Idempotency-Key": str(uuid4())}, json={"slot_id": slot_id})
        assert response.status_code == 201, response.text
        return response.json()

    original = reserve(patient, target)
    before = reserve(independent, other)
    for actor in (first, second):
        _join(c, actor, primary, start)

    incident = f"{schedule}/disruptions/{uuid4()}"
    absent = c.put(incident, headers=owner, json={
        "cause": "staff_absence", "professional_id": primary["professional_id"], "blocks_appointments": True,
        "start_at": start.isoformat(), "end_at": (start + timedelta(hours=1)).isoformat(),
    })
    assert absent.status_code == 200, absent.text
    blocked = _issue(c, owner, target)
    assert (blocked.status_code, blocked.json()["code"]) == (409, "SLOT_UNAVAILABLE"), blocked.text

    restored = c.put(incident + "/resolve", headers=owner)
    assert restored.status_code == 200, restored.text
    still_taken = _issue(c, owner, target)
    assert (still_taken.status_code, still_taken.json()["code"]) == (409, "SLOT_UNAVAILABLE"), still_taken.text
    assert c.get(bookings, headers=patient).json() == [original]
    for actor in (first, second):
        assert c.get(OFFERS, headers=actor).json() == {"items": []}

    cancelled = c.patch(f"{bookings}/{original['id']}", headers=patient,
                        json={"action": "cancel", "expected_version": original["version"]})
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled", cancelled.text
    offer = _issue(c, owner, target)
    assert offer.status_code == 201, offer.text
    assert c.get(OFFERS, headers=first).json() == {"items": [offer.json()]}
    assert c.get(OFFERS, headers=second).json() == {"items": []}
    assert c.get(bookings, headers=first).json() == []
    accepted = c.post(f"{OFFERS}/{offer.json()['id']}/accept",
                      headers=first | {"Idempotency-Key": str(uuid4())},
                      json={"expected_version": offer.json()["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == target, accepted.text
    assert accepted.json()["token_number"] == before["token_number"] + 1
    assert c.get(bookings, headers=independent).json() == [before]
    [history] = c.get(bookings, headers=patient).json()
    assert (history["id"], history["status"], history["slot"]["id"]) == (original["id"], "cancelled", target)


def test_east_closure_preserves_west_serving_visit_and_requires_next_explicit_dispatch(
    schedule_client: TestClient, monkeypatch,
) -> None:
    from app import live_queue_api, schedule_api

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    patient, fresh = login(c), login(c)
    east, west = [_branch(c, owner, label) for label in ("Synthetic east", "Synthetic west")]
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    queue = "/api/v1/queue"

    class Clock(datetime):
        stamp = start - timedelta(minutes=10)

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    for module in (live_queue_api, schedule_api):
        monkeypatch.setattr(module, "datetime", Clock)

    def create(path: str, body: dict, actor: dict = owner) -> dict:
        response = c.post(path, headers=actor | {"Idempotency-Key": uuid4().hex}, json=body)
        assert response.status_code == 201, response.text
        return response.json()

    def slot(branch: dict, offset: int, allocation: str) -> str:
        return str(_slot(c, owner, fields | {"branch_id": branch["id"]}, start + timedelta(minutes=offset),
                         allocation=allocation, published=allocation == "appointment"))

    first_reserve, second_reserve = (slot(west, offset, "walk_in") for offset in (0, 45))
    confirmed_slot, closed_slot = (slot(east, offset, "appointment") for offset in (90, 135))
    bookings = SCHEDULE + "/bookings"
    original = create(bookings, {"slot_id": confirmed_slot}, patient)
    service = {"service_id": fields["service_id"]}
    counter = create(queue + "/counters", service | {"name": "West reception"})
    roster = c.get(queue + "/counter-staff", headers=owner)
    assert roster.status_code == 200, roster.text
    owner_id = next(row["user_id"] for row in roster.json() if row["role"] == "owner")
    assert c.put(f"{queue}/counters/{counter['id']}/assignments/{owner_id}",
                 headers=owner, json={"assigned": True}).status_code == 200
    lane = create(queue + "/sessions", service)
    root = f"{queue}/sessions/{lane['id']}"
    first, second = [create(root + "/tokens", {}) for _ in range(2)]

    def call(ticket: dict, reserve: str) -> dict:
        return create(root + "/call-next", {"counter_id": counter["id"], "slot_id": reserve,
                      "expected_token_id": ticket["id"], "expected_version": ticket["version"]})

    def active():
        response = c.get(queue + "/my-counters", headers=owner)
        assert response.status_code == 200, response.text
        [counter] = response.json()
        return counter["active"]

    def waiting():
        response = c.get(root + "/tokens", headers=owner)
        assert response.status_code == 200, response.text
        return [row["id"] for row in response.json()]

    called = call(first, first_reserve)
    Clock.stamp = start
    visit = f"{SCHEDULE}/reception-bookings/{called['id']}"
    serving = c.patch(visit, headers=owner, json={"action": "start", "expected_version": called["version"]})
    assert serving.status_code == 200 and serving.json()["status"] == "serving", serving.text
    snapshot = active()
    assert snapshot["id"] == called["id"]

    incident = f"{PATH}/{uuid4()}"
    closure = c.put(incident, headers=owner, json=window(start, start + timedelta(hours=4)) | {
        "cause": "branch_closure", "branch_id": east["id"], "blocks_appointments": True,
    })
    assert closure.status_code == 200, closure.text
    assert active() == snapshot and waiting() == [second["id"]]
    assert c.get(bookings, headers=patient).json() == [original]
    refused = c.post(bookings, headers=fresh | {"Idempotency-Key": uuid4().hex}, json={"slot_id": closed_slot})
    assert (refused.status_code, refused.json()["code"]) == (409, "SLOT_UNAVAILABLE"), refused.text

    Clock.stamp = start + timedelta(minutes=30)
    completed = c.patch(visit, headers=owner, json={"action": "complete", "expected_version": serving.json()["version"]})
    assert completed.status_code == 200 and completed.json()["status"] == "completed", completed.text
    assert active() is None and waiting() == [second["id"]]
    next_visit = call(second, second_reserve)
    assert next_visit["token_number"] == second["token_number"] and active()["id"] == next_visit["id"]
    assert c.put(incident + "/resolve", headers=owner).status_code == 200
    create(bookings, {"slot_id": closed_slot}, fresh)
    assert active()["id"] == next_visit["id"] and waiting() == []
    assert c.get(bookings, headers=patient).json() == [original]


def test_reception_books_only_explicit_relief_provider_during_absence(schedule_client: TestClient) -> None:
    from test_slot_assignments import professional

    c = schedule_client
    owner, primary = setup(c, timezone="UTC")
    desk = _member(c, owner, "receptionist")
    customer, neighbor = login(c), login(c)
    relief = primary | professional(c, owner, "Synthetic relief provider")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    original_slot = _slot(c, owner, primary, start)
    affected_spare = _slot(c, owner, primary, start + timedelta(hours=1))
    relief_slot = _slot(c, owner, relief, start + timedelta(hours=1))
    adjacent_slot = _slot(c, owner, relief, start + timedelta(hours=2))
    _booking(c, customer, original_slot)
    _booking(c, neighbor, adjacent_slot)
    bookings = SCHEDULE + "/bookings"
    reception = SCHEDULE + "/reception-bookings"
    original = c.get(bookings, headers=customer).json()
    untouched = c.get(bookings, headers=neighbor).json()
    incident = f"{PATH}/{uuid4()}"
    absent = c.put(incident, headers=owner, json=window(start, start + timedelta(hours=3)) | {
        "cause": "staff_absence", "professional_id": primary["professional_id"], "blocks_appointments": True,
    })
    assert absent.status_code == 200, absent.text

    headers = desk | {"Idempotency-Key": uuid4().hex}
    blocked = c.post(reception, headers=headers, json={"slot_id": affected_spare})
    assert (blocked.status_code, blocked.json()["code"]) == (409, "SLOT_UNAVAILABLE"), blocked.text
    listed = c.get(reception, headers=desk)
    assert listed.status_code == 200, listed.text
    assert {row["id"] for row in listed.json()} == {original[0]["id"], untouched[0]["id"]}
    assert c.get(bookings, headers=customer).json() == original

    selection = {"slot_id": relief_slot}
    fallback = c.post(reception, headers=headers, json=selection)
    assert fallback.status_code == 201, fallback.text
    receipt = fallback.json()
    assert receipt["slot"]["id"] == relief_slot
    assert receipt["slot"]["professional_id"] == relief["professional_id"]
    assert receipt["token_number"] == untouched[0]["token_number"] + 1
    assert c.put(incident + "/resolve", headers=owner).status_code == 200
    retried = c.post(reception, headers=headers, json=selection)
    assert retried.status_code == 201 and retried.json() == receipt, retried.text
    visible = c.get(SCHEDULE + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": start.date()})
    assert visible.status_code == 200, visible.text
    assert [row["id"] for row in visible.json()] == [affected_spare]
    assert c.get(bookings, headers=customer).json() == original
    assert c.get(bookings, headers=neighbor).json() == untouched


def test_reception_receipt_replays_during_scoped_closure_without_losing_adjacent_capacity(schedule_client: TestClient) -> None:
    from test_customer_reschedule import key
    from test_slot_assignments import professional

    c = schedule_client
    owner, primary = setup(c, timezone="UTC")
    desk = _member(c, owner, "receptionist")
    east, west = [_branch(c, owner, label) for label in ("Synthetic east practice", "Synthetic west practice")]
    first = primary | {"branch_id": east["id"]}
    second = primary | professional(c, owner, "Independent clinician") | {"branch_id": west["id"]}
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    booked_slot = _slot(c, owner, first, start)
    affected = _slot(c, owner, first, start + timedelta(hours=1))
    open_slot = _slot(c, owner, second, start + timedelta(hours=1))
    reception = SCHEDULE + "/reception-bookings"
    original_key = key(desk)
    original_body = {"slot_id": booked_slot}
    original = c.post(reception, headers=original_key, json=original_body)
    assert original.status_code == 201, original.text
    incident = f"{PATH}/{uuid4()}"
    closed = c.put(incident, headers=owner, json=window(start, start + timedelta(hours=2)) | {
        "cause": "branch_closure", "branch_id": east["id"], "blocks_appointments": True,
    })
    assert closed.status_code == 200, closed.text

    denied = c.post(reception, headers=key(desk), json={"slot_id": affected})
    assert (denied.status_code, denied.json()["code"]) == (409, "SLOT_UNAVAILABLE"), denied.text
    exact = c.post(reception, headers=original_key, json=original_body)
    assert exact.status_code == 201 and exact.json() == original.json(), exact.text
    new = c.post(reception, headers=key(desk), json={"slot_id": open_slot})
    assert new.status_code == 201, new.text
    assert new.json()["slot"]["id"] == open_slot
    assert new.json()["token_number"] == original.json()["token_number"] + 1
    current = c.get(reception, headers=desk)
    assert current.status_code == 200, current.text
    assert {row["id"]: row for row in current.json()} == {
        original.json()["id"]: original.json(), new.json()["id"]: new.json(),
    }
