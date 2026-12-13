"""Opt-in group travel integration checks on disposable PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, time, timedelta

from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from test_appointment_recovery import _slot
from test_booking_groups import BOOKINGS, GROUPS, counts, dependent, items
from test_branch_travel_api import TRAVEL, settings
from test_customer_reschedule import book, key, slot
from test_group_reschedule import group, move
from test_locations import BRANCHES, _branch, _resource
from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_slot_assignments import professional

schedule_client = booking_fixture


def test_group_checkout_requires_configured_direction_and_upper_finish_buffer(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    start = datetime.now(UTC) + timedelta(days=3)
    a, b = [_branch(c, owner, name)["id"] for name in ("East", "West")]
    from_east = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "branch_id": a, "starts_at": start.isoformat(), "published": True, "buffer_min": 10,
    })
    assert from_east.status_code == 201, from_east.text
    east = from_east.json()["id"]
    west = slot(c, owner, ids | {"branch_id": b}, start + timedelta(hours=1))
    return_east = slot(c, owner, ids | {"branch_id": a}, start + timedelta(hours=2))
    payload = items(east, west)
    path = f"{TRAVEL}/{a}/{b}"
    assert c.post(GROUPS + "/preview", headers=customer, json=payload).json()["code"] == "GROUP_BRANCH_CHANGE"
    assert c.put(path, headers=owner, json=settings(minutes=25)).status_code == 200
    assert c.post(GROUPS + "/preview", headers=customer, json=payload).json()["code"] == "GROUP_TRAVEL_TIME_CONFLICT"
    assert c.post(GROUPS, headers=key(customer), json=payload | {"accept_risk": True}).json()["code"] == (
        "GROUP_TRAVEL_TIME_CONFLICT")
    assert c.post(GROUPS + "/preview", headers=customer, json=items(west, return_east)).json()["code"] == (
        "GROUP_BRANCH_CHANGE")
    assert counts(c, owner) == (0, 0, 0)
    assert c.put(path, headers=owner, json=settings(version=1, minutes=20)).status_code == 200
    quote = c.post(GROUPS + "/preview", headers=customer, json=payload)
    assert quote.status_code == 200, quote.text
    reviewed = quote.json()
    public = c.get("/api/v1/schedule/catalog", params={"tenant_id": owner["X-Tenant-ID"]})
    assert public.status_code == 200, public.text
    by_id = {row["id"]: row for row in public.json()}
    assert [row["id"] for row in reviewed["slots"]] == [east, west]
    identifying_fields = ("id", "tenant_id", "service_id", "timezone", "starts_at")
    for row in reviewed["slots"]:
        assert {field: row[field] for field in identifying_fields} == {
            field: by_id[row["id"]][field] for field in identifying_fields
        }
        assert all(isinstance(row[field], str) for field in ("service", "professional", "branch_name"))
    assert reviewed["deadline"] is None and reviewed["risk"] == "none"
    assert datetime.fromisoformat(reviewed["estimated_finish"]) <= datetime.fromisoformat(reviewed["upper_finish"])
    assert counts(c, owner) == (0, 0, 0)
    saved = group(c, customer, [east, west])
    assert saved["estimated_finish"] == reviewed["estimated_finish"]


def test_independent_attendees_may_use_different_branches_without_routes(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    partner = dependent(c, customer)
    east, west = [_branch(c, owner, name)["id"] for name in ("East", "West")]
    start = datetime.now(UTC) + timedelta(days=3)
    ids_b = ids | professional(c, owner, "Different provider")
    east_slot = slot(c, owner, ids | {"branch_id": east}, start)
    west_slot = slot(c, owner, ids_b | {"branch_id": west}, start)
    body = {"items": [{"slot_id": east_slot}, {"slot_id": west_slot, "dependent_id": partner["id"]}]}
    quote = c.post(GROUPS + "/preview", headers=customer, json=body)
    assert quote.status_code == 200, quote.text
    saved = c.post(GROUPS, headers=key(customer), json=body)
    assert saved.status_code == 201, saved.text


def test_single_and_whole_group_moves_recheck_policy_without_touching_originals(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    a, b = [_branch(c, owner, name)["id"] for name in ("East", "West")]
    start = datetime.now(UTC) + timedelta(days=3)
    slots = [slot(c, owner, ids | {"branch_id": branch}, start + timedelta(hours=index))
             for index, branch in enumerate((a, a, b, a, b))]
    original = group(c, customer, slots[:2])
    path = f"{GROUPS}/{original['id']}"
    route_path = f"{TRAVEL}/{a}/{b}"
    assert c.put(route_path, headers=owner, json=settings(minutes=20)).status_code == 200
    single_path = f"{BOOKINGS}/{original['items'][1]['id']}/reschedule"
    single = c.post(single_path, headers=key(customer), json={"slot_id": slots[2], "expected_version": 1})
    assert single.status_code == 201, single.text
    after_single = c.get(path, headers=customer).json()
    assert [x["slot"]["id"] for x in after_single["items"]] == [slots[0], slots[2]]

    payload = move(after_single, slots[3:])
    quote = c.post(f"{path}/reschedule/preview", headers=customer, json=payload)
    assert quote.status_code == 200, quote.text
    edited = c.patch(f"{BRANCHES}/{b}", headers=owner, json={"expected_version": 1, "name": "West relocated"})
    assert edited.status_code == 200, edited.text
    attempted = c.post(f"{path}/reschedule", headers=key(customer), json=payload)
    assert attempted.status_code == 409 and attempted.json()["code"] == "GROUP_BRANCH_CHANGE", attempted.text
    assert counts(c, owner) == (3, 1, 3)
    current = c.get(path, headers=customer).json()
    assert [(i["id"], i["status"], i["version"]) for i in current["items"]] == [
        (i["id"], "confirmed", i["version"]) for i in after_single["items"]
    ]
    updated = c.put(route_path, headers=owner, json=settings(version=1, destination=2, minutes=20))
    assert updated.status_code == 200, updated.text
    moved = c.post(f"{path}/reschedule", headers=key(customer), json=payload)
    assert moved.status_code == 201, moved.text
    assert [x["slot"]["id"] for x in moved.json()["items"]] == slots[3:]


def test_travel_disable_racing_group_checkout_has_one_serial_effect(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    a, b = [_branch(c, owner, name)["id"] for name in ("East", "West")]
    start = datetime.now(UTC) + timedelta(days=3)
    east, west = [slot(c, owner, ids | {"branch_id": branch}, start + timedelta(hours=i))
                  for i, branch in enumerate((a, b))]
    route_path = f"{TRAVEL}/{a}/{b}"
    assert c.put(route_path, headers=owner, json=settings(minutes=15)).status_code == 200
    with ThreadPoolExecutor(max_workers=2) as pool:
        disable = pool.submit(c.put, route_path, headers=owner,
                              json=settings(version=1, minutes=15, enabled=False))
        create = pool.submit(c.post, GROUPS, headers=key(customer), json=items(east, west))
        assert disable.result().status_code == 200
        result = create.result()
    if result.status_code == 201:
        saved = c.get(f"{GROUPS}/{result.json()['id']}", headers=customer).json()
        assert {row["status"] for row in saved["items"]} == {"confirmed"}
        assert counts(c, owner) == (2, 1, 2)
    else:
        assert result.status_code == 409 and result.json()["code"] == "GROUP_BRANCH_CHANGE", result.text
        assert counts(c, owner) == (0, 0, 0)


def test_changed_travel_rejects_risk_consent_without_moving_any_group_member(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    east, west = [_branch(c, owner, name)["id"] for name in ("East", "West")]
    start = datetime.now(UTC) + timedelta(days=3)
    slots = [
        slot(c, owner, ids | {"branch_id": branch}, start + timedelta(hours=index))
        for index, branch in enumerate((east, east, east, west))
    ]
    deadline = start + timedelta(hours=3, minutes=10)
    original = group(c, customer, slots[:2], deadline=deadline.isoformat())
    path = f"{GROUPS}/{original['id']}"
    leg = f"{TRAVEL}/{east}/{west}"
    assert c.put(leg, headers=owner, json=settings(minutes=20)).status_code == 200
    payload = move(original, slots[2:])
    estimate = c.post(f"{path}/reschedule/preview", headers=customer, json=payload)
    assert estimate.status_code == 200, estimate.text
    assert estimate.json()["requires_risk_acceptance"] is True

    # A longer route still has current branch versions. Finish-by consent
    # does not permit an infeasible itinerary even after a successful quote.
    assert c.put(leg, headers=owner, json=settings(version=1, minutes=45)).status_code == 200
    confirm_path = f"{path}/reschedule"
    confirmation = key(customer)
    refused = c.post(confirm_path, headers=confirmation, json=payload | {"accept_risk": True})
    assert (refused.status_code, refused.json()["code"]) == (409, "GROUP_TRAVEL_TIME_CONFLICT")
    assert c.get(path, headers=customer).json() == original
    assert counts(c, owner) == (2, 1, 2)

    assert c.put(leg, headers=owner, json=settings(version=2, minutes=20)).status_code == 200
    no_consent = c.post(confirm_path, headers=key(customer), json=payload)
    assert (no_consent.status_code, no_consent.json()["code"]) == (409, "DEADLINE_RISK")
    assert c.get(path, headers=customer).json() == original
    moved = c.post(confirm_path, headers=confirmation, json=payload | {"accept_risk": True})
    assert moved.status_code == 201, moved.text
    assert [member["slot"]["id"] for member in moved.json()["items"]] == slots[2:]
    assert counts(c, owner) == (4, 1, 4)


def test_local_day_finish_by_route_quote_does_not_hold_capacity(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="Asia/Kolkata")
    customer, other = login(c), login(c)
    east, west = [_branch(c, owner, name)["id"] for name in ("East", "West")]
    local = ZoneInfo("Asia/Kolkata")
    day = datetime.now(local).date() + timedelta(days=3)
    east_at = datetime.combine(day, time(4, 50), local)
    west_at = datetime.combine(day, time(5, 50), local)
    deadline = datetime.combine(day, time(6, 30), local)
    assert east_at.astimezone(UTC).date() < west_at.astimezone(UTC).date()
    east_slot = str(_slot(c, owner, ids | {"branch_id": east}, east_at, buffer=10))
    west_slot = str(_slot(c, owner, ids | {"branch_id": west}, west_at, buffer=10))
    path = f"{TRAVEL}/{east}/{west}"
    configured = c.put(path, headers=owner, json=settings(minutes=20))
    assert configured.status_code == 200, configured.text

    catalog = "/api/v1/schedule/catalog"
    filters = {"tenant_id": owner["X-Tenant-ID"], "visit_day": day.isoformat(), "finish_by": "06:30"}
    returned = c.get(catalog, params=filters)
    assert returned.status_code == 200, returned.text
    assert [row["id"] for row in returned.json()] == [east_slot, west_slot]
    assert datetime.fromisoformat(returned.json()[-1]["upper_finish"]) == deadline
    before_boundary = c.get(catalog, params=filters | {"finish_by": "06:29"})
    assert [row["id"] for row in before_boundary.json()] == [east_slot]

    payload = items(east_slot, west_slot) | {"deadline": deadline.isoformat()}
    quote = c.post(GROUPS + "/preview", headers=customer, json=payload)
    assert quote.status_code == 200, quote.text
    assert quote.json()["risk"] == "on_track"
    assert counts(c, owner) == (0, 0, 0)

    reserved = book(c, other, west_slot)
    assert [row["id"] for row in c.get(catalog, params=filters).json()] == [east_slot]
    checkout = key(customer)
    refused = c.post(GROUPS, headers=checkout, json=payload)
    assert (refused.status_code, refused.json()["code"]) == (409, "SLOT_UNAVAILABLE")
    assert counts(c, owner) == (1, 0, 1)
    assert c.get(BOOKINGS, headers=customer).json() == []

    cancelled = c.patch(f"{BOOKINGS}/{reserved['id']}", headers=other,
                        json={"action": "cancel", "expected_version": reserved["version"]})
    assert cancelled.status_code == 200, cancelled.text
    saved = c.post(GROUPS, headers=checkout, json=payload)
    assert saved.status_code == 201, saved.text
    assert saved.json()["risk"] == "on_track"
    assert [row["slot"]["id"] for row in saved.json()["items"]] == [east_slot, west_slot]
    assert counts(c, owner) == (3, 1, 3)


def test_weekend_midnight_group_move_revalidates_only_travelling_attendee(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="Asia/Kolkata")
    customer = login(c)
    family = dependent(c, customer)
    helper = ids | professional(c, owner, "Independent family provider")
    east, west, north = [_branch(c, owner, name) for name in ("East", "West", "North")]
    stations = {branch["id"]: _resource(c, owner, branch["id"], "Treatment station")["id"]
                for branch in (east, west, north)}
    local = ZoneInfo("Asia/Kolkata")
    earliest = datetime.now(local).date() + timedelta(days=2)
    saturday = earliest + timedelta(days=(5 - earliest.weekday()) % 7)
    east_at = datetime.combine(saturday, time(23, 15), local)
    after_midnight = east_at + timedelta(hours=1)
    assert east_at.weekday() == 5 and after_midnight.weekday() == 6
    assert east_at.astimezone(UTC).date() == after_midnight.astimezone(UTC).date()

    def window(fields: dict, branch: dict, at: datetime, buffer: int = 0) -> str:
        return str(_slot(c, owner, fields | {"branch_id": branch["id"], "resource_id": stations[branch["id"]]},
                         at, buffer=buffer))

    old_east = window(ids, east, east_at - timedelta(hours=4))
    old_followup = window(ids, east, east_at - timedelta(hours=3))
    old_family = window(helper, north, east_at - timedelta(hours=4))
    initial = items(old_east, old_followup, old_family)
    initial["items"][2]["dependent_id"] = family["id"]
    confirmed = c.post(GROUPS, headers=key(customer), json=initial)
    assert confirmed.status_code == 201, confirmed.text
    original = confirmed.json()
    new_east = window(ids, east, east_at, buffer=10)
    new_west = window(ids, west, after_midnight)
    new_family = window(helper, north, after_midnight)
    route = f"{TRAVEL}/{east['id']}/{west['id']}"
    assert c.put(route, headers=owner, json=settings(minutes=20)).status_code == 200
    path = f"{GROUPS}/{original['id']}"
    payload = move(original, [new_east, new_west, new_family])
    quote = c.post(path + "/reschedule/preview", headers=customer, json=payload)
    assert quote.status_code == 200, quote.text

    # The dependent is already at North and needs no routing entry to West.
    # Only the account attendee travels; increasing that leg by one minute
    # invalidates the whole move, even the independently feasible family slot.
    assert c.put(route, headers=owner, json=settings(version=1, minutes=21)).status_code == 200
    attempt_key = key(customer)
    rejected = c.post(path + "/reschedule", headers=attempt_key, json=payload)
    assert rejected.status_code == 409 and rejected.json()["code"] == "GROUP_TRAVEL_TIME_CONFLICT", rejected.text
    assert c.get(path, headers=customer).json() == original
    assert counts(c, owner) == (3, 1, 3)
    assert c.put(route, headers=owner, json=settings(version=2, minutes=20)).status_code == 200
    assert c.get(path, headers=customer).json() == original
    moved = c.post(path + "/reschedule", headers=attempt_key, json=payload)
    assert moved.status_code == 201, moved.text
    updated = moved.json()
    assert [row["slot"]["id"] for row in updated["items"]] == [new_east, new_west, new_family]
    assert updated["items"][2]["dependent"]["id"] == family["id"]
    assert c.post(path + "/reschedule", headers=attempt_key, json=payload).json() == updated
    assert counts(c, owner) == (6, 1, 6)


def test_two_attendees_crossing_branches_need_both_routes_and_keep_confirmed_receipt(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    guest = dependent(c, customer)
    separate_provider = ids | professional(c, owner, "Parallel family provider")
    east, west = [_branch(c, owner, name)["id"] for name in ("East", "West")]
    start = datetime.now(UTC) + timedelta(days=3)
    later = start + timedelta(hours=1)
    first_east = str(_slot(c, owner, ids | {"branch_id": east}, start, buffer=10))
    first_west = str(_slot(c, owner, separate_provider | {"branch_id": west}, start, buffer=10))
    second_west = slot(c, owner, ids | {"branch_id": west}, later)
    second_east = slot(c, owner, separate_provider | {"branch_id": east}, later)
    payload = {"items": [
        {"slot_id": first_east},
        {"slot_id": first_west, "dependent_id": guest["id"]},
        {"slot_id": second_west},
        {"slot_id": second_east, "dependent_id": guest["id"]},
    ]}
    outward, returning = (f"{TRAVEL}/{east}/{west}", f"{TRAVEL}/{west}/{east}")
    assert c.put(outward, headers=owner, json=settings(minutes=20)).status_code == 200
    assert c.put(returning, headers=owner, json=settings(minutes=21)).status_code == 200

    preview = c.post(GROUPS + "/preview", headers=customer, json=payload)
    assert (preview.status_code, preview.json()["code"]) == (409, "GROUP_TRAVEL_TIME_CONFLICT"), preview.text
    receipt_key = key(customer)
    refused = c.post(GROUPS, headers=receipt_key, json=payload)
    assert (refused.status_code, refused.json()["code"]) == (409, "GROUP_TRAVEL_TIME_CONFLICT"), refused.text
    assert counts(c, owner) == (0, 0, 0)

    assert c.put(returning, headers=owner, json=settings(version=1, minutes=20)).status_code == 200
    assert c.post(GROUPS + "/preview", headers=customer, json=payload).status_code == 200
    assert counts(c, owner) == (0, 0, 0)
    confirmation = c.post(GROUPS, headers=receipt_key, json=payload)
    assert confirmation.status_code == 201, confirmation.text
    receipt = confirmation.json()
    assert {(row["slot"]["id"], (row.get("dependent") or {}).get("id")) for row in receipt["items"]} == {
        (first_east, None), (second_west, None), (first_west, guest["id"]), (second_east, guest["id"]),
    }
    assert {row["status"] for row in receipt["items"]} == {"confirmed"}
    assert counts(c, owner) == (4, 1, 4)

    assert c.put(returning, headers=owner, json=settings(version=2, minutes=20, enabled=False)).status_code == 200
    assert c.get(f"{GROUPS}/{receipt['id']}", headers=customer).json() == receipt
    retry = c.post(GROUPS, headers=receipt_key, json=payload)
    assert retry.status_code == 201 and retry.json() == receipt, retry.text
    assert counts(c, owner) == (4, 1, 4)


def test_group_move_waits_for_branch_reopening_and_restored_direction(
    schedule_client: TestClient,
) -> None:
    from uuid import uuid4

    c = schedule_client
    owner, ids = setup(c, timezone="Asia/Kolkata")
    customer = login(c)
    east, west = [_branch(c, owner, name) for name in ("Synthetic East", "Synthetic West")]
    west_room = _resource(c, owner, west["id"], "Synthetic West room")
    start = (datetime.now(UTC) + timedelta(days=3)).replace(hour=4, minute=30, second=0, microsecond=0)
    old_slots = [slot(c, owner, ids | {"branch_id": east["id"]}, start + timedelta(hours=i)) for i in range(2)]
    original = group(c, customer, old_slots)
    saved_path = f"{GROUPS}/{original['id']}"
    new_start = start + timedelta(days=1)
    depart = str(_slot(c, owner, ids | {"branch_id": east["id"]}, new_start, buffer=10))
    arrival = new_start + timedelta(hours=1)
    destination = slot(c, owner, ids | {"branch_id": west["id"], "resource_id": west_room["id"]}, arrival)
    route = f"{TRAVEL}/{east['id']}/{west['id']}"
    assert c.put(route, headers=owner, json=settings(minutes=20)).status_code == 200
    body = move(original, [depart, destination])
    preview = c.post(saved_path + "/reschedule/preview", headers=customer, json=body)
    assert preview.status_code == 200, preview.text
    assert counts(c, owner) == (2, 1, 2)

    interruption = f"/api/v1/schedule/disruptions/{uuid4()}"
    closure = c.put(interruption, headers=owner, json={
        "cause": "branch_closure", "branch_id": west["id"], "blocks_appointments": True,
        "start_at": arrival.isoformat(), "end_at": (arrival + timedelta(hours=1)).isoformat(),
    })
    assert closure.status_code == 200, closure.text
    headers = key(customer)
    action = saved_path + "/reschedule"

    def blocked(code: str) -> None:
        result = c.post(action, headers=headers, json=body)
        assert result.status_code == 409 and result.json()["code"] == code, result.text
        assert c.get(saved_path, headers=customer).json() == original
        assert counts(c, owner) == (2, 1, 2)

    blocked("SLOT_UNAVAILABLE")
    assert c.put(route, headers=owner, json=settings(version=1, minutes=20, enabled=False)).status_code == 200
    assert c.put(interruption + "/resolve", headers=owner).status_code == 200
    blocked("GROUP_BRANCH_CHANGE")

    assert c.put(route, headers=owner, json=settings(version=2, minutes=20)).status_code == 200
    assert c.get(saved_path, headers=customer).json() == original
    moved = c.post(action, headers=headers, json=body)
    assert moved.status_code == 201, moved.text
    receipt = moved.json()
    assert [(visit["slot"]["id"], visit["token_number"]) for visit in receipt["items"]] == [
        (depart, 3), (destination, 4),
    ]
    repeated = c.post(action, headers=headers, json=body)
    assert repeated.status_code == 201 and repeated.json() == receipt
    assert counts(c, owner) == (4, 1, 4)


def test_live_early_branch_overrun_requires_explicit_later_group_travel_choice(
    schedule_client: TestClient, monkeypatch,
) -> None:
    from app import schedule_api

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    customer, earlier_customer, neighboring_customer = (login(c) for _ in range(3))
    east, west = [_branch(c, owner, name)["id"] for name in ("Recovery east", "Recovery west")]
    first = fields | {"branch_id": east}
    second = fields | professional(c, owner, "West clinician") | {"branch_id": west}
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    advised_route = c.put(f"{TRAVEL}/{east}/{west}", headers=owner, json=settings(minutes=20))
    assert advised_route.status_code == 200, advised_route.text
    initial = group(c, customer, [slot(c, owner, first, start + timedelta(hours=5)),
                                  slot(c, owner, first, start + timedelta(hours=6))])
    earlier = book(c, earlier_customer, slot(c, owner, first, start))
    east_target = slot(c, owner, first, start + timedelta(hours=1))
    tight_west = slot(c, owner, second, start + timedelta(hours=2))
    neighboring = book(c, neighboring_customer, slot(c, owner, second, start + timedelta(hours=2, minutes=30)))
    safe_west = slot(c, owner, second, start + timedelta(hours=3, minutes=15))
    root = f"{GROUPS}/{initial['id']}"
    action = root + "/reschedule"

    class Clock(datetime):
        stamp = start

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", Clock)
    tight = move(initial, [east_target, tight_west])
    preview = c.post(action + "/preview", headers=customer, json=tight)
    assert preview.status_code == 200, preview.text
    reception = f"/api/v1/schedule/reception-bookings/{earlier['id']}"
    checked = c.patch(reception, headers=owner, json={"action": "check_in", "expected_version": earlier["version"]})
    assert checked.status_code == 200, checked.text
    serving = c.patch(reception, headers=owner, json={"action": "start", "expected_version": checked.json()["version"]})
    assert serving.status_code == 200, serving.text
    Clock.stamp = start + timedelta(minutes=20)
    extended = c.patch(reception, headers=owner, json={
        "action": "extend", "expected_version": serving.json()["version"], "remaining_min": 60,
    })
    assert extended.status_code == 200, extended.text

    rejected = c.post(action, headers=key(customer), json=tight | {"accept_risk": True})
    assert (rejected.status_code, rejected.json()["code"]) == (409, "GROUP_TRAVEL_TIME_CONFLICT"), rejected.text
    assert [row["id"] for row in c.get(root, headers=customer).json()["items"]] == [
        row["id"] for row in initial["items"]
    ]
    assert counts(c, owner) == (4, 1, 4)

    reviewed_choice = move(initial, [east_target, safe_west])
    assert c.post(action + "/preview", headers=customer, json=reviewed_choice).status_code == 200
    headers = key(customer)
    committed = c.post(action, headers=headers, json=reviewed_choice)
    assert committed.status_code == 201, committed.text
    receipt = committed.json()
    assert [row["slot"]["id"] for row in receipt["items"]] == [east_target, safe_west]
    assert c.post(action, headers=headers, json=reviewed_choice).json() == receipt
    assert c.get(BOOKINGS, headers=neighboring_customer).json() == [neighboring]
    assert counts(c, owner) == (6, 1, 6)
