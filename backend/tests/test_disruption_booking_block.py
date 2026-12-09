"""An explicit disruption block affects only new overlapping appointments."""
from datetime import UTC, datetime, time, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from test_appointment_offers import OFFERS, _issue, _join, _slot
from test_appointment_recovery import _booking, _branch, _resource
from test_schedule_api import login, schedule_client as schedule_fixture, setup
from test_schedule_disruptions import PATH, window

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
