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
