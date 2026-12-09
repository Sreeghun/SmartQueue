"""Public discovery ignores archived capacity without changing reservations."""
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from test_appointment_recovery import _booking, _slot
from test_locations import _branch, _resource
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture


def test_catalog_ignores_archived_assignments_before_grouping(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="Asia/Kolkata")
    customer = login(c)
    archived = _branch(c, owner, "Former location")
    other = _branch(c, owner, "Open location")
    resource = _resource(c, owner, other["id"], "Archived chair")
    day = (datetime.now(ZoneInfo("Asia/Kolkata")) + timedelta(days=2)).date()
    start = datetime.combine(day, datetime.min.time(), ZoneInfo("Asia/Kolkata")).astimezone(UTC)
    branch_fields = fields | {"branch_id": archived["id"]}
    booked_slot = _slot(c, owner, branch_fields, start + timedelta(hours=8))
    booking = _booking(c, customer, booked_slot)
    closed = _slot(c, owner, branch_fields, start + timedelta(hours=9))
    inactive = _slot(c, owner, fields | {"branch_id": other["id"], "resource_id": resource["id"]},
                     start + timedelta(hours=10))
    eligible = _slot(c, owner, fields | {"branch_id": other["id"]}, start + timedelta(hours=11))
    unassigned = _slot(c, owner, fields, start + timedelta(hours=12))
    catalog = "/api/v1/schedule/catalog"
    params = {"tenant_id": owner["X-Tenant-ID"], "limit": 1, "one_per_business": "true"}
    assert [s["id"] for s in c.get(catalog, params=params).json()] == [str(closed)]
    for path in (f"/api/v1/branches/{archived['id']}", f"/api/v1/resources/{resource['id']}"):
        response = c.patch(path, headers=owner, json={"expected_version": 1, "active": False})
        assert response.status_code == 200, response.text

    for by_date in ({}, {"day": day.isoformat()}, {"visit_day": day.isoformat()}):
        reply = c.get(catalog, params=params | by_date)
        assert reply.status_code == 200, reply.text
        assert [s["id"] for s in reply.json()] == [str(eligible)]
    visible = c.get(catalog, params={"tenant_id": owner["X-Tenant-ID"], "day": day.isoformat()}).json()
    assert [s["id"] for s in visible] == [str(eligible), str(unassigned)]
    bookings = c.get("/api/v1/schedule/bookings", headers=customer).json()
    assert [(b["id"], b["status"], b["slot"]["id"]) for b in bookings] == [
        (str(booking), "confirmed", str(booked_slot)),
    ]

    restored = c.patch(f"/api/v1/resources/{resource['id']}", headers=owner,
                       json={"expected_version": 2, "active": True})
    assert restored.status_code == 200, restored.text
    assert [s["id"] for s in c.get(catalog, params=params).json()] == [str(inactive)]
    assert c.get("/api/v1/schedule/bookings", headers=customer).json()[0]["status"] == "confirmed"
