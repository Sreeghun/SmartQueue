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
