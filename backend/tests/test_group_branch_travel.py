"""Opt-in group travel integration checks on disposable PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from test_booking_groups import BOOKINGS, GROUPS, counts, dependent, items
from test_branch_travel_api import TRAVEL, settings
from test_customer_reschedule import key, slot
from test_group_reschedule import group, move
from test_locations import BRANCHES, _branch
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
    assert counts(c, owner) == (0, 0, 0)
    saved = group(c, customer, [east, west])
    assert saved["estimated_finish"] == quote.json()["estimated_finish"]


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
