from datetime import UTC, datetime, time, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
from sqlalchemy import func, select, update

from app.main import app
from app.models import RecurringSchedule
from app.recurring import refresh_due
from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_rolling_rules_scope_refresh_and_catalog(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    other, _ = setup(c)
    outsider = login(c)
    zone = ZoneInfo("Asia/Kolkata")
    tomorrow = datetime.now(zone).date() + timedelta(days=1)
    payload = ids | {"first_date": tomorrow.isoformat(), "opens": "09:00", "closes": "11:00",
                     "weekdays": list(range(7)), "buffer_min": 0, "walk_in_every": 2,
                     "horizon_days": 7, "closed_dates": [(tomorrow + timedelta(days=1)).isoformat()]}
    path = "/api/v1/schedule/recurring"
    tenant = owner["X-Tenant-ID"]
    assert c.post(path, json=payload).status_code == 401
    assert c.post(path, headers=other, json=payload).status_code == 404
    assert c.post(path, headers=outsider | {"X-Tenant-ID": tenant}, json=payload).status_code == 404
    assert c.post(path, headers=owner, json=payload | {"price": 1}).status_code == 422
    # A pre-existing manual reservation is protected even when the new rule overlaps it.
    manual = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": datetime.combine(tomorrow, time(9), zone).isoformat(),
        "buffer_min": 0, "published": False, "allocation": "recovery",
    })
    assert manual.status_code == 201, manual.text
    result = c.post(path, headers=owner, json=payload)
    assert result.status_code == 201, result.text
    rule = result.json()
    assert rule["created"] == 19 and rule["conflicts"] == 1 and rule["active"]
    assert c.post(path, headers=owner, json=payload).status_code == 409
    assert c.get(path, headers=other).json() == []
    assert c.get(path, headers=owner).json()[0]["id"] == rule["id"]
    catalog = "/api/v1/schedule/catalog"
    params = {"tenant_id": tenant, "day": tomorrow.isoformat()}
    slots = c.get(catalog, params=params).json()
    assert len(slots) == 1 and all(s["allocation"] == "appointment" for s in slots)
    assert c.get(catalog, params={"day": tomorrow.isoformat()}).status_code == 422
    assert c.get(catalog, params=params | {"day": (tomorrow + timedelta(days=1)).isoformat()}).json() == []
    assert len(c.get(catalog, params={"tenant_id": tenant, "one_per_business": True}).json()) == 1
    before = {s["id"] for s in slots}
    # Put this fixture first in the bounded sweep even on a reused test database.
    # Only its refresh time changes; other tenants' test data is left intact.
    with app.state.engine.begin() as conn:
        oldest = conn.scalar(select(func.min(RecurringSchedule.next_refresh_at)).where(RecurringSchedule.active))
        due_before = min(oldest or datetime.now(UTC), datetime.now(UTC)) - timedelta(seconds=1)
        conn.execute(update(RecurringSchedule).where(RecurringSchedule.id == UUID(rule["id"])).values(
            next_refresh_at=due_before))
    refresh_due(app.state.engine)
    refreshed = c.get(path, headers=owner).json()[0]
    assert refreshed["created"] == 0 and refreshed["existing"] == 19 and refreshed["conflicts"] == 1
    assert {s["id"] for s in c.get(catalog, params=params).json()} == before
    assert any(s["id"] == manual.json()["id"] and s["allocation"] == "recovery" for s in c.get("/api/v1/schedule/slots", headers=owner).json())
    stop = f'{path}/{rule["id"]}/stop'
    assert c.post(stop, headers=other).status_code == 404
    assert c.post(stop, headers=owner).json()["active"] is False
    assert {s["id"] for s in c.get(catalog, params=params).json()} == before


def test_rolling_resume_obeys_local_midnight_closure_and_preserves_booking(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    zone = ZoneInfo("Asia/Kolkata")
    day = datetime.now(zone).date() + timedelta(days=2)
    next_day = day + timedelta(days=1)
    path = "/api/v1/schedule"
    closures = path + "/appointment-closures"

    def catalog(local_day):
        return c.get(path + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": local_day.isoformat()}).json()

    assert c.put(closures, headers=owner, json={"day": next_day.isoformat()}).status_code == 200
    created = c.post(path + "/recurring", headers=owner, json=ids | {
        "first_date": day.isoformat(), "opens": "00:15", "closes": "01:15",
        "weekdays": list(range(7)), "buffer_min": 0, "horizon_days": 7,
    })
    assert created.status_code == 201, created.text
    rule = created.json()
    available = catalog(day)
    assert len(available) == 2
    assert not catalog(next_day)
    expected = datetime.combine(day, time(0, 15), zone).astimezone(UTC)
    assert expected.date() < day
    first = next(row for row in available if datetime.fromisoformat(row["starts_at"]) == expected)
    booked = c.post(path + "/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": first["id"]})
    assert booked.status_code == 201, booked.text
    state = f"{path}/recurring/{rule['id']}"
    assert c.post(state + "/stop", headers=owner).json()["active"] is False
    assert c.put(closures, headers=owner, json={"day": day.isoformat()}).status_code == 200
    resumed = c.post(state + "/resume", headers=owner)
    assert resumed.status_code == 200 and resumed.json()["active"] is True, resumed.text
    assert resumed.json()["created"] == 0
    assert resumed.json()["skipped_days"] == 2
    assert not catalog(day) and not catalog(next_day)
    retained, = c.get(path + "/bookings", headers=customer).json()
    assert (retained["id"], retained["status"], retained["slot"]["id"]) == (
        booked.json()["id"], "confirmed", first["id"],
    )


def test_paused_revision_resumes_around_new_resource_occupation(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    original_customer, other_customer = login(c), login(c)
    zone = ZoneInfo("Asia/Kolkata")
    day = datetime.now(zone).date() + timedelta(days=2)
    closure = day + timedelta(days=1)
    eligible = closure + timedelta(days=1)
    path = "/api/v1/schedule"
    branch = c.post("/api/v1/branches", headers=owner, json={"name": "East", "timezone": "Asia/Kolkata"})
    assert branch.status_code == 201, branch.text
    resource = c.post("/api/v1/resources", headers=owner, json={
        "branch_id": branch.json()["id"], "name": "Shared room", "kind": "Room",
    })
    assert resource.status_code == 201, resource.text
    assignment = {"branch_id": branch.json()["id"], "resource_id": resource.json()["id"]}
    policy = {"first_date": day.isoformat(), "opens": "09:00", "closes": "09:30",
              "weekdays": list(range(7)), "buffer_min": 0, "horizon_days": 7}

    def catalog(local_day):
        reply = c.get(path + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": local_day.isoformat()})
        assert reply.status_code == 200, reply.text
        return reply.json()

    def book(customer, slot_id):
        booked = c.post(path + "/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                        json={"slot_id": slot_id})
        assert booked.status_code == 201, booked.text
        history = c.get(path + "/bookings", headers=customer)
        assert history.status_code == 200, history.text
        return history.json()

    created = c.post(path + "/recurring", headers=owner, json=ids | assignment | policy)
    assert created.status_code == 201, created.text
    rule = f'{path}/recurring/{created.json()["id"]}'
    initial, = catalog(day)
    original = book(original_customer, initial["id"])
    assert c.post(rule + "/stop", headers=owner).json()["active"] is False

    substitute = c.post(path + "/professionals", headers=owner, json={"name": "Second professional", "specialty": "Synthetic service"})
    assert substitute.status_code == 201, substitute.text
    taken = c.post(path + "/slots", headers=owner, json=ids | assignment | {
        "professional_id": substitute.json()["id"], "starts_at": datetime.combine(day, time(10), zone).isoformat(),
        "buffer_min": 0, "published": True,
    })
    assert taken.status_code == 201, taken.text
    competing = book(other_customer, taken.json()["id"])
    assert c.put(path + "/appointment-closures", headers=owner, json={"day": closure.isoformat()}).status_code == 200

    previous_eligible, = catalog(eligible)
    revised = c.patch(rule, headers=owner, json=policy | {"opens": "10:00", "closes": "10:30"})
    assert revised.status_code == 200 and revised.json()["active"] is False, revised.text
    assert catalog(eligible) == [previous_eligible]

    resumed = c.post(rule + "/resume", headers=owner)
    assert resumed.status_code == 200 and resumed.json()["active"] is True, resumed.text
    assert resumed.json()["conflicts"] == 1 and resumed.json()["skipped_days"] == 1
    assert not catalog(day)
    assert not catalog(closure)
    open_slots = catalog(eligible)
    assert len(open_slots) == 2
    assert {datetime.fromisoformat(row["starts_at"]).astimezone(zone).time() for row in open_slots} == {
        time(9), time(10),
    }
    assert previous_eligible in open_slots
    repeated = c.post(rule + "/resume", headers=owner)
    assert repeated.status_code == 200, repeated.text
    renewed, previous = repeated.json(), resumed.json()
    assert datetime.fromisoformat(renewed.pop("next_refresh_at")) == datetime.fromisoformat(previous.pop("next_refresh_at"))
    assert renewed == previous
    assert catalog(eligible) == open_slots
    assert c.get(path + "/bookings", headers=original_customer).json() == original
    assert c.get(path + "/bookings", headers=other_customer).json() == competing
