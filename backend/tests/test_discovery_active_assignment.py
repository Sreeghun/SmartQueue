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


def test_archived_branch_keeps_confirmed_visit_serviceable_and_reactivation_restores_free_slots(
    schedule_client: TestClient, monkeypatch,
) -> None:
    from app import schedule_api
    from test_customer_reschedule import book, key
    from test_service_modes import _member
    from test_slot_assignments import professional

    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    desk = _member(c, owner, "receptionist")
    patient, neighbor, first_new = (login(c) for _ in range(3))
    east, west = [_branch(c, owner, label) for label in ("Original practice", "Independent practice")]
    west_fields = fields | professional(c, owner, "Independent clinician") | {"branch_id": west["id"]}
    east_fields = fields | {"branch_id": east["id"]}
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    reserved = str(_slot(c, owner, east_fields, start))
    future = str(_slot(c, owner, east_fields, start + timedelta(hours=1)))
    neighboring = str(_slot(c, owner, west_fields, start + timedelta(hours=1)))
    original = book(c, patient, reserved)
    kept = book(c, neighbor, neighboring)
    bookings = "/api/v1/schedule/bookings"
    inventory = f"/api/v1/branches/{east['id']}"
    archived = c.patch(inventory, headers=owner, json={"active": False, "expected_version": 1})
    assert archived.status_code == 200, archived.text
    assert c.get(bookings, headers=patient).json() == [original]

    def visible() -> set[str]:
        response = c.get("/api/v1/schedule/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": start.date()})
        assert response.status_code == 200, response.text
        return {row["id"] for row in response.json()}

    assert visible() == set()
    attempt = key(first_new)
    denied = c.post(bookings, headers=attempt, json={"slot_id": future})
    assert (denied.status_code, denied.json()["code"]) == (409, "SLOT_UNAVAILABLE"), denied.text

    class Clock(datetime):
        stamp = start

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", Clock)
    path = f"/api/v1/schedule/reception-bookings/{original['id']}"
    version = original["version"]
    for action, status in (("check_in", "checked_in"), ("start", "serving"), ("complete", "completed")):
        if action == "complete":
            Clock.stamp += timedelta(minutes=30)
        response = c.patch(path, headers=desk, json={"action": action, "expected_version": version})
        assert response.status_code == 200 and response.json()["status"] == status, response.text
        version = response.json()["version"]
        assert (response.json()["slot"]["id"], response.json()["token_number"]) == (reserved, original["token_number"])
    assert visible() == set()

    reopened = c.patch(inventory, headers=owner, json={"active": True, "expected_version": archived.json()["version"]})
    assert reopened.status_code == 200, reopened.text
    assert visible() == {future}
    confirmed = c.post(bookings, headers=attempt, json={"slot_id": future})
    assert confirmed.status_code == 201 and confirmed.json()["slot"]["id"] == future, confirmed.text
    assert confirmed.json()["token_number"] == kept["token_number"] + 1
    [completed] = c.get(bookings, headers=patient).json()
    assert (completed["id"], completed["status"], completed["version"]) == (original["id"], "completed", version)
    assert c.get(bookings, headers=neighbor).json() == [kept]
