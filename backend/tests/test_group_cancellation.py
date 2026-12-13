"""Whole-group lifecycle, real PostgreSQL locks and privacy."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ScheduleEvent
from test_appointment_check_in import REDEEM, issue
from test_booking_groups import BOOKINGS, GROUPS, items
from test_customer_reschedule import book, key, slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture


def group(c: TestClient, now: datetime) -> tuple[dict, dict, dict, dict, list[str]]:
    owner, ids = setup(c, timezone="UTC" if now.hour < 21 else "America/New_York")
    customer = login(c)
    slots = [slot(c, owner, ids, now + timedelta(hours=i)) for i in (1, 2)]
    result = c.post(GROUPS, headers=key(customer), json=items(*slots))
    assert result.status_code == 201, result.text
    return owner, ids, customer, result.json(), slots


def members(receipt: dict) -> dict:
    return {"members": [{"booking_id": item["id"], "expected_version": item["version"]}
                        for item in receipt["items"]]}


def event_count(c: TestClient, receipt: dict) -> int:
    with Session(c.app.state.engine) as db:
        return len(db.scalars(select(ScheduleEvent).where(
            ScheduleEvent.booking_id.in_([UUID(item["id"]) for item in receipt["items"]]),
            ScheduleEvent.action == "cancel_group",
        )).all())


def test_atomic_private_cancellation_releases_capacity_and_invalidates_qr(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _, customer, receipt, slots = group(c, datetime.now(UTC))
    outsider = login(c)
    path = f"{GROUPS}/{receipt['id']}/cancel"
    body = members(receipt)
    assert c.post(path, json=body).status_code == 401
    for actor in (owner, outsider):
        assert c.post(path, headers=actor, json=body).status_code == 404
    duplicate = {"members": [body["members"][0]] * 2}
    assert c.post(path, headers=customer, json=duplicate).status_code == 422
    invalid = {"members": [body["members"][0], {"booking_id": str(uuid4()), "expected_version": 1}]}
    assert c.post(path, headers=customer, json=invalid).json()["code"] == "STALE_GROUP_MEMBERSHIP"
    codes = [issue(c, customer, f"{BOOKINGS}/{item['id']}/check-in-code")["code"] for item in receipt["items"]]

    def cancel(reverse: bool) -> dict:
        payload = {"members": body["members"][::-1]} if reverse else body
        response = c.post(path, headers=customer, json=payload)
        assert response.status_code == 200, response.text
        return response.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, retry = list(pool.map(cancel, [False, True]))
    assert first == retry == {"id": receipt["id"], "items": [
        {"id": item["id"], "version": 2, "status": "cancelled"} for item in receipt["items"]
    ]}
    assert event_count(c, receipt) == 2
    assert all(c.post(REDEEM, headers=owner, json={"code": code}).status_code == 409 for code in codes)
    assert [book(c, outsider, slot_id)["status"] for slot_id in slots] == ["confirmed", "confirmed"]


def test_stale_or_ineligible_member_leaves_other_members_untouched(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _, customer, receipt, _ = group(c, datetime.now(UTC))
    first, _ = receipt["items"]
    base = f"{GROUPS}/{receipt['id']}"
    status = c.patch(f"/api/v1/schedule/reception-bookings/{first['id']}", headers=owner,
                     json={"action": "check_in", "expected_version": first["version"]})
    assert status.status_code == 200, status.text
    stale = c.post(base + "/cancel", headers=customer, json=members(receipt))
    assert stale.json()["code"] == "STALE_VERSION"
    current = c.get(base, headers=customer).json()
    blocked = c.post(base + "/cancel", headers=customer, json=members(current))
    assert blocked.status_code == 409 and blocked.json()["code"] == "GROUP_CANCELLATION_UNAVAILABLE"
    assert c.get(base, headers=customer).json()["items"][1]["status"] == "confirmed"
    assert event_count(c, receipt) == 0


def test_manually_cancelled_members_never_count_as_group_replay(schedule_client: TestClient) -> None:
    c = schedule_client
    _, _, customer, receipt, _ = group(c, datetime.now(UTC))
    for item in receipt["items"]:
        result = c.patch(f"{BOOKINGS}/{item['id']}", headers=customer,
                         json={"action": "cancel", "expected_version": item["version"]})
        assert result.status_code == 200, result.text
    result = c.post(f"{GROUPS}/{receipt['id']}/cancel", headers=customer, json=members(receipt))
    assert result.status_code == 409 and result.json()["code"] == "STALE_VERSION"
    assert event_count(c, receipt) == 0

def test_group_cancellation_and_individual_reschedule_cannot_partially_win(schedule_client: TestClient) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids, customer, receipt, _ = group(c, now)
    moved_from, untouched = receipt["items"]
    replacement = slot(c, owner, ids, now + timedelta(hours=3))
    base = f"{GROUPS}/{receipt['id']}"
    with ThreadPoolExecutor(max_workers=2) as pool:
        group_result = pool.submit(c.post, base + "/cancel", headers=customer, json=members(receipt))
        move_result = pool.submit(c.post, f"{BOOKINGS}/{moved_from['id']}/reschedule",
                                  headers=key(customer), json={
                                      "slot_id": replacement, "expected_version": moved_from["version"],
                                  })
        cancelled, moved = group_result.result(), move_result.result()
    current = c.get(base, headers=customer).json()["items"]
    if cancelled.status_code == 200:
        assert moved.status_code == 409, moved.text
        assert [item["status"] for item in current] == ["cancelled", "cancelled"]
        assert event_count(c, receipt) == 2
    else:
        assert moved.status_code == 201, moved.text
        assert cancelled.status_code == 409 and cancelled.json()["code"] == "STALE_GROUP_MEMBERSHIP"
        assert [item["id"] for item in current] == [moved.json()["id"], untouched["id"]]
        assert [item["status"] for item in current] == ["confirmed", "confirmed"]
        assert event_count(c, receipt) == 0


def test_group_cancellation_releases_closed_day_slots_only_after_reopen(
    schedule_client: TestClient,
) -> None:
    from test_appointment_offers import OFFERS, _issue, _join
    from test_service_modes import _member

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    manager = _member(c, owner, "manager")
    customer, waitlisted, neighboring = login(c), login(c), login(c)
    start = (datetime.now(UTC) + timedelta(days=3)).replace(hour=9, minute=0, second=0, microsecond=0)
    first, second, adjacent = [slot(c, owner, ids, start + timedelta(hours=i)) for i in range(3)]
    day = start.date().isoformat()
    initial = c.post(GROUPS, headers=key(customer), json=items(first, second))
    assert initial.status_code == 201, initial.text
    receipt = initial.json()
    kept = book(c, neighboring, adjacent)
    _join(c, waitlisted, ids, start)
    closures = "/api/v1/schedule/appointment-closures"
    assert c.put(closures, headers=manager, json={"day": day}).status_code == 200

    group_path = f"{GROUPS}/{receipt['id']}"
    snapshot = c.get(group_path, headers=customer)
    assert snapshot.status_code == 200, snapshot.text
    assert [(member["id"], member["version"], member["status"]) for member in snapshot.json()["items"]] == [
        (member["id"], member["version"], "confirmed") for member in receipt["items"]
    ]
    cancelled = c.post(group_path + "/cancel", headers=customer, json=members(receipt))
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json() == {"id": receipt["id"], "items": [
        {"id": member["id"], "version": member["version"] + 1, "status": "cancelled"}
        for member in receipt["items"]
    ]}
    replay = c.post(group_path + "/cancel", headers=customer, json=members(receipt))
    assert replay.status_code == 200 and replay.json() == cancelled.json()
    assert event_count(c, receipt) == 2

    for target in (first, second):
        blocked = _issue(c, manager, target)
        assert blocked.status_code == 409 and blocked.json()["code"] == "SLOT_UNAVAILABLE", blocked.text
    assert c.get(OFFERS, headers=waitlisted).json() == {"items": []}
    assert c.get(BOOKINGS, headers=neighboring).json() == [kept]
    assert c.delete(f"{closures}/{day}", headers=manager).status_code == 200
    assert c.get(BOOKINGS, headers=waitlisted).json() == []
    pending = _issue(c, manager, first)
    assert pending.status_code == 201, pending.text
    offered = pending.json()
    assert c.get(OFFERS, headers=waitlisted).json() == {"items": [offered]}
    assert c.get(BOOKINGS, headers=waitlisted).json() == []
    accepted = c.post(f"{OFFERS}/{offered['id']}/accept", headers=key(waitlisted),
                      json={"expected_version": offered["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == first, accepted.text
    assert accepted.json()["token_number"] == kept["token_number"] + 1
    assert book(c, neighboring, second)["token_number"] == kept["token_number"] + 2
    assert next(visit for visit in c.get(BOOKINGS, headers=neighboring).json() if visit["id"] == kept["id"]) == kept
    assert event_count(c, receipt) == 2


def test_group_cancellation_releases_two_slots_to_fifo_without_duplicate_bookings(schedule_client: TestClient) -> None:
    from test_appointment_offers import OFFERS, _issue, _join
    from test_booking_groups import counts

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    family, first, second, third, neighboring = (login(c) for _ in range(5))
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    targets = [slot(c, owner, fields, start + timedelta(hours=i)) for i in range(2)]
    independent = book(c, neighboring, slot(c, owner, fields, start + timedelta(hours=2)))
    created = c.post(GROUPS, headers=key(family), json=items(*targets))
    assert created.status_code == 201, created.text
    group = created.json()
    for actor in (first, second, third):
        _join(c, actor, fields, start)

    for target in targets:
        unavailable = _issue(c, owner, target)
        assert (unavailable.status_code, unavailable.json()["code"]) == (409, "SLOT_UNAVAILABLE"), unavailable.text
    cancellation = f"{GROUPS}/{group['id']}/cancel"
    cancelled = c.post(cancellation, headers=family, json=members(group))
    assert cancelled.status_code == 200, cancelled.text
    assert counts(c, owner) == (3, 1, 3)
    for actor in (first, second, third):
        assert c.get(OFFERS, headers=actor).json() == {"items": []}
        assert c.get(BOOKINGS, headers=actor).json() == []

    offers = []
    for actor, target in zip((first, second), targets, strict=True):
        offer = _issue(c, owner, target)
        assert offer.status_code == 201, offer.text
        assert c.get(OFFERS, headers=actor).json() == {"items": [offer.json()]}
        assert c.get(BOOKINGS, headers=actor).json() == []
        offers.append(offer.json())
    assert c.get(OFFERS, headers=third).json() == {"items": []}
    replay = c.post(cancellation, headers=family, json=members(group))
    assert replay.status_code == 200 and replay.json() == cancelled.json(), replay.text
    assert event_count(c, group) == 2

    # Customers can accept in either order; each acceptance uses only its own held slot.
    for actor, offer, token in ((second, offers[1], 4), (first, offers[0], 5)):
        consent = key(actor)
        path = f"{OFFERS}/{offer['id']}/accept"
        payload = {"expected_version": offer["version"]}
        accepted = c.post(path, headers=consent, json=payload)
        assert accepted.status_code == 201, accepted.text
        assert (accepted.json()["slot"]["id"], accepted.json()["token_number"]) == (offer["slot_id"], token)
        assert c.post(path, headers=consent, json=payload).json() == accepted.json()
        assert c.get(BOOKINGS, headers=actor).json() == [accepted.json()]
    assert c.get(BOOKINGS, headers=third).json() == []
    assert c.get(BOOKINGS, headers=neighboring).json() == [independent]
    assert counts(c, owner) == (5, 1, 5)


def test_cancelling_one_dependent_frees_only_their_group_slot_for_waitlist(schedule_client: TestClient) -> None:
    from test_appointment_offers import OFFERS, _issue, _join
    from test_booking_groups import counts, dependent
    from test_locations import _branch, _resource

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    family, waiting, neighbor = (login(c) for _ in range(3))
    attendee = dependent(c, family)
    branch = _branch(c, owner, "Shared-room clinic")
    room = _resource(c, owner, branch["id"], "Shared treatment room")
    assigned = fields | {"branch_id": branch["id"], "resource_id": room["id"]}
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    kept_slot, released_slot, adjacent = [slot(c, owner, assigned, start + timedelta(hours=i)) for i in range(3)]
    body = items(kept_slot, released_slot)
    body["items"][1]["dependent_id"] = attendee["id"]
    made = c.post(GROUPS, headers=key(family), json=body)
    assert made.status_code == 201, made.text
    receipt = made.json()
    kept, cancelled = receipt["items"]
    independent = book(c, neighbor, adjacent)
    _join(c, waiting, fields, start)

    response = c.patch(f"{BOOKINGS}/{cancelled['id']}", headers=family,
                       json={"action": "cancel", "expected_version": cancelled["version"]})
    assert response.status_code == 200 and response.json()["status"] == "cancelled", response.text
    assert response.json()["dependent"] == attendee
    assert c.get(OFFERS, headers=waiting).json() == {"items": []}
    assert c.get(BOOKINGS, headers=waiting).json() == []
    blocked = _issue(c, owner, kept_slot)
    assert (blocked.status_code, blocked.json()["code"]) == (409, "SLOT_UNAVAILABLE"), blocked.text
    offered = _issue(c, owner, released_slot)
    assert offered.status_code == 201, offered.text
    offer = offered.json()
    assert c.get(OFFERS, headers=waiting).json() == {"items": [offer]}
    accepted = c.post(f"{OFFERS}/{offer['id']}/accept", headers=key(waiting), json={"expected_version": offer["version"]})
    assert accepted.status_code == 201, accepted.text
    assert (accepted.json()["slot"]["id"], accepted.json()["token_number"]) == (released_slot, 4)

    group = c.get(f"{GROUPS}/{receipt['id']}", headers=family)
    assert group.status_code == 200, group.text
    history = {row["id"]: row for row in group.json()["items"]}
    assert set(history) == {kept["id"], cancelled["id"]}
    assert history[kept["id"]] == kept
    assert history[cancelled["id"]]["status"] == "cancelled"
    assert history[cancelled["id"]]["token_number"] == cancelled["token_number"]
    assert c.get(BOOKINGS, headers=neighbor).json() == [independent]
    assert counts(c, owner) == (4, 1, 4)
    assert event_count(c, receipt) == 0


def test_group_cancellation_during_equipment_fault_reopens_only_healthy_member_slot(schedule_client: TestClient) -> None:
    from test_locations import _branch, _resource

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    family, new_customer, neighbor = (login(c) for _ in range(3))
    branch = _branch(c, owner, "Synthetic equipment clinic")
    machine, backup = [_resource(c, owner, branch["id"], label) for label in ("Primary equipment", "Independent equipment")]
    at = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    fault_scope = fields | {"branch_id": branch["id"], "resource_id": machine["id"]}
    healthy_scope = fields | {"branch_id": branch["id"], "resource_id": backup["id"]}
    first = slot(c, owner, fault_scope, at)
    second = slot(c, owner, healthy_scope, at + timedelta(hours=1))
    kept = book(c, neighbor, slot(c, owner, healthy_scope, at + timedelta(hours=2)))
    registered = c.post(GROUPS, headers=key(family), json=items(first, second))
    assert registered.status_code == 201, registered.text
    original = registered.json()
    incident = f"/api/v1/schedule/disruptions/{uuid4()}"
    reported = c.put(incident, headers=owner, json={
        "cause": "equipment_failure", "branch_id": branch["id"], "resource_id": machine["id"],
        "blocks_appointments": True, "start_at": at.isoformat(), "end_at": (at + timedelta(hours=3)).isoformat(),
    })
    assert reported.status_code == 200, reported.text

    def available() -> list[str]:
        response = c.get("/api/v1/schedule/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": at.date()})
        assert response.status_code == 200, response.text
        return [row["id"] for row in response.json()]

    path = f"{GROUPS}/{original['id']}"
    assert available() == []
    assert c.get(path, headers=family).json() == original
    cancelled = c.post(path + "/cancel", headers=family, json=members(original))
    assert cancelled.status_code == 200, cancelled.text
    assert available() == [second]
    replacement = book(c, new_customer, second)
    assert replacement["token_number"] == max(item["token_number"] for item in original["items"]) + 1
    assert c.put(incident + "/resolve", headers=owner).status_code == 200
    assert available() == [first]
    repeated = c.post(path + "/cancel", headers=family, json=members(original))
    assert repeated.status_code == 200 and repeated.json() == cancelled.json(), repeated.text
    assert event_count(c, original) == 2
    assert c.get(BOOKINGS, headers=new_customer).json() == [replacement]
    assert c.get(BOOKINGS, headers=neighbor).json() == [kept]
