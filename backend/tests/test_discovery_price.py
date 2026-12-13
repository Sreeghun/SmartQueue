"""Tenant-authored display prices and budget filtering in PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from test_schedule_api import login, schedule_client as schedule_fixture, setup
from test_service_modes import _member

schedule_client = schedule_fixture


def test_price_updates_are_authorized_versioned_and_audited(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    other, _ = setup(c)
    manager = _member(c, owner, "manager")
    reception = _member(c, owner, "receptionist")
    path = f"/api/v1/services/{ids['service_id']}/price"
    payload = {"price_minor": 25000, "expected_version": 1}
    assert c.patch(path, json=payload).status_code == 401
    assert c.patch(path, headers=other, json=payload).status_code == 404
    assert c.patch(path, headers=reception, json=payload).status_code == 403
    for invalid in (-1, True, "100", 1.25, 100000001):
        assert c.patch(path, headers=owner, json=payload | {"price_minor": invalid}).status_code == 422
    assert c.patch(path, headers=owner, json={"expected_version": 1}).status_code == 422

    def update(amount: int) -> int:
        return c.patch(path, headers=manager, json=payload | {"price_minor": amount}).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(update, (25000, 35000))) == [200, 409]
    listed = c.get("/api/v1/services", headers=owner).json()["items"][0]
    assert listed["price_minor"] in (25000, 35000) and listed["price_version"] == 2
    unchanged = c.patch(path, headers=owner, json={
        "price_minor": listed["price_minor"], "expected_version": 2,
    })
    assert unchanged.status_code == 200 and unchanged.json() == listed
    cleared = c.patch(path, headers=owner, json={"price_minor": None, "expected_version": 2})
    assert cleared.status_code == 200 and cleared.json()["price_minor"] is None
    audit = c.get("/api/v1/staff/audit", headers=owner).json()
    assert sum(row["action"] == "service_price_changed" for row in audit) == 2


def test_public_budget_filters_before_grouping_and_keeps_prices_out_of_bookings(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    start = datetime.now(UTC) + timedelta(days=1)
    created = []
    for index, amount in enumerate((None, 90000, 45000, 0, 0)):
        service = c.post("/api/v1/services", headers=owner,
                         json={"name": "Example haircut", "duration_min": 30, "capacity": 1, "price_minor": amount})
        assert service.status_code == 201, service.text
        slot = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
            "service_id": service.json()["id"], "starts_at": (start + timedelta(hours=index)).isoformat(),
            "published": index != 3,
        })
        assert slot.status_code == 201, slot.text
        created.append(slot.json()["id"])
    catalog = "/api/v1/schedule/catalog"
    params = {"tenant_id": owner["X-Tenant-ID"], "one_per_business": "true", "service": "haircut", "limit": 1}
    for budget, index, expected in ((None, 0, None), (90000, 1, 90000), (45000, 2, 45000), (0, 4, 0)):
        filtered = params if budget is None else params | {"max_price_minor": budget}
        response = c.get(catalog, params=filtered)
        assert response.status_code == 200, response.text
        row, = response.json()
        assert (row["id"], row["price_minor"], row["price_currency"]) == (
            created[index], expected, "INR" if expected is not None else None,
        )
    for bad in (-1, "10.5", 100000001):
        assert c.get(catalog, params=params | {"max_price_minor": bad}).status_code == 422
    customer = login(c)
    booking = c.post("/api/v1/schedule/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                     json={"slot_id": created[2]})
    assert booking.status_code == 201, booking.text
    assert "price_minor" not in booking.json()["slot"]


def test_repricing_changes_public_budget_without_altering_hold_or_existing_receipt(schedule_client: TestClient) -> None:
    from test_appointment_offers import OFFERS, _issue, _join, _slot
    from test_customer_reschedule import key

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    manager = _member(c, owner, "manager")
    customer, waitlisted, new_customer = (login(c) for _ in range(3))
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    schedule = "/api/v1/schedule"
    bookings = schedule + "/bookings"
    price = f"/api/v1/services/{fields['service_id']}/price"
    cheap = c.patch(price, headers=manager, json={"price_minor": 25000, "expected_version": 1})
    assert cheap.status_code == 200, cheap.text
    existing_slot, held_slot, free_slot = [_slot(c, owner, fields, start + timedelta(hours=i)) for i in range(3)]
    original_body = {"slot_id": existing_slot}
    original_key = key(customer)
    reserved = c.post(bookings, headers=original_key, json=original_body)
    assert reserved.status_code == 201, reserved.text
    _join(c, waitlisted, fields, start)
    offered = _issue(c, owner, held_slot)
    assert offered.status_code == 201, offered.text

    def matches(budget: int) -> list[tuple[str, int]]:
        response = c.get(schedule + "/catalog", params={
            "tenant_id": owner["X-Tenant-ID"], "day": start.date(), "max_price_minor": budget,
        })
        assert response.status_code == 200, response.text
        return [(row["id"], row["price_minor"]) for row in response.json()]

    assert matches(25000) == [(free_slot, 25000)]
    updated = c.patch(price, headers=manager, json={"price_minor": 35000, "expected_version": 2})
    assert updated.status_code == 200 and updated.json()["price_version"] == 3, updated.text
    assert matches(25000) == [] and matches(35000) == [(free_slot, 35000)]
    original_retry = c.post(bookings, headers=original_key, json=original_body)
    assert original_retry.status_code == 201 and original_retry.json() == reserved.json(), original_retry.text
    assert c.get(OFFERS, headers=waitlisted).json() == {"items": [offered.json()]}
    assert c.get(bookings, headers=waitlisted).json() == []

    hold = offered.json()
    accepted = c.post(f"{OFFERS}/{hold['id']}/accept", headers=key(waitlisted), json={"expected_version": hold["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == held_slot, accepted.text
    fresh = c.post(bookings, headers=key(new_customer), json={"slot_id": free_slot})
    assert fresh.status_code == 201, fresh.text
    assert matches(35000) == []
    for actor, receipt in ((customer, reserved), (waitlisted, accepted), (new_customer, fresh)):
        assert "price_minor" not in receipt.json()["slot"]
        assert c.get(bookings, headers=actor).json() == [receipt.json()]
    assert [response.json()["token_number"] for response in (reserved, accepted, fresh)] == [1, 2, 3]
