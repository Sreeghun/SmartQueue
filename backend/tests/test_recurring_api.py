from datetime import UTC, datetime, time, timedelta
from uuid import UUID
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
