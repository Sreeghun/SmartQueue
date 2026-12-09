"""Global discovery uses the local date of each business."""
from datetime import UTC, datetime, time, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from test_appointment_recovery import _slot
from test_schedule_api import schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture
PATH = "/api/v1/schedule/catalog"


def test_discovery_visit_date_uses_business_timezone_before_limit(schedule_client: TestClient) -> None:
    c = schedule_client
    target = datetime.now(UTC).date() + timedelta(days=3)
    midnight = datetime.combine(target, time.min, UTC)
    local = f"Date fixture {uuid4().hex}"
    rows = []
    for tz, offset, published in (
        ("UTC", -3, True), ("Asia/Kolkata", -2, False),
        ("Asia/Kolkata", -1, True), ("UTC", 3, True),
    ):
        owner, fields = setup(c, timezone=tz)
        profile = c.post("/api/v1/businesses/profile", headers=owner, json={"locality": local, "description": ""})
        assert profile.status_code == 200, profile.text
        rows.append(str(_slot(c, owner, fields, midnight + timedelta(hours=offset), published=published)))
    params = {"locality": local, "limit": 1, "one_per_business": "true", "service": "synthetic"}
    assert [r["id"] for r in c.get(PATH, params=params).json()] == [rows[0]]
    response = c.get(PATH, params=params | {"visit_day": target.isoformat()})
    assert response.status_code == 200, response.text
    assert [r["id"] for r in response.json()] == [rows[2]]
    all_matches = c.get(PATH, params=params | {"limit": 5, "visit_day": target.isoformat()})
    assert [r["id"] for r in all_matches.json()] == [rows[2], rows[3]]
    assert c.get(PATH, params=params | {"visit_day": "2026-02-30"}).status_code == 422
    assert c.get(PATH, params=params | {"visit_day": target.isoformat(), "day": target.isoformat()}).status_code == 422
    assert c.get(PATH, params=params | {"visit_day": target.isoformat(), "from_time": midnight.isoformat()}).status_code == 422
    assert c.get(PATH, params=params | {"visit_day": (target + timedelta(days=400)).isoformat()}).json() == []
