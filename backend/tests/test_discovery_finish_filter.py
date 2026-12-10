"""Public finish cutoff ranks actual available forecasts in business-local time."""
from datetime import UTC, date, datetime, time, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import catalog_finish
from app.catalog_finish import finish_cutoffs
from test_appointment_recovery import _booking, _slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture
PATH = "/api/v1/schedule/catalog"


def test_finish_cutoffs_are_business_local_and_reject_dst_ambiguities() -> None:
    assert finish_cutoffs(date(2026, 3, 8), "02:30", {"Asia/Kolkata", "America/New_York"}) == {
        "Asia/Kolkata": datetime(2026, 3, 7, 21, tzinfo=UTC),
    }
    assert finish_cutoffs(date(2026, 11, 1), "01:30", {"UTC", "America/New_York"}) == {
        "UTC": datetime(2026, 11, 1, 1, 30, tzinfo=UTC),
    }


def test_finish_filter_applies_upper_bound_before_grouping_and_limit(schedule_client: TestClient) -> None:
    c = schedule_client
    target = datetime.now(UTC).date() + timedelta(days=3)
    midnight = datetime.combine(target, time.min, UTC)
    locality = f"Finish fixture {uuid4().hex}"

    def nearby(tz: str) -> tuple[dict[str, str], dict[str, str]]:
        owner, fields = setup(c, timezone=tz)
        assert c.post("/api/v1/businesses/profile", headers=owner,
                      json={"locality": locality, "description": ""}).status_code == 200
        return owner, fields

    india, primary = nearby("Asia/Kolkata")
    uk, uk_fields = nearby("UTC")
    professional = c.post("/api/v1/schedule/professionals", headers=india,
                          json={"name": "Other specialist", "specialty": "Synthetic"})
    assert professional.status_code == 201, professional.text
    india_late = _slot(c, india, primary, midnight + timedelta(hours=8), buffer=90)
    india_match = _slot(c, india, primary | {"professional_id": professional.json()["id"]},
                       midnight + timedelta(hours=8, minutes=45), buffer=15)
    uk_match = _slot(c, uk, uk_fields, midnight + timedelta(hours=14, minutes=10), buffer=15)
    params = {"visit_day": target.isoformat(), "locality": locality, "service": "synthetic",
              "one_per_business": "true", "limit": 1}
    assert [row["id"] for row in c.get(PATH, params=params).json()] == [str(india_late)]
    filtered = c.get(PATH, params=params | {"finish_by": "15:00"})
    assert filtered.status_code == 200, filtered.text
    assert [row["id"] for row in filtered.json()] == [str(india_match)]
    assert datetime.fromisoformat(filtered.json()[0]["upper_finish"]) == midnight + timedelta(hours=9, minutes=30)
    assert [row["id"] for row in c.get(PATH, params=params | {
        "finish_by": "15:00", "limit": 2,
    }).json()] == [str(india_match), str(uk_match)]
    assert c.get(PATH, params=params | {"finish_by": "14:50"}).json() == []
    invalid = c.get(PATH, params={"finish_by": "15:00"})
    assert invalid.status_code == 422 and invalid.json()["code"] == "FINISH_DATE_REQUIRED"
    assert c.get(PATH, params=params | {"finish_by": "24:00"}).status_code == 422
    assert c.get(PATH, params=params | {"finish_by": "15:00+00:00"}).status_code == 422


def test_finish_limits_fail_explicitly_without_changing_normal_search(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, fields = setup(c, timezone="UTC")
    target = datetime.now(UTC).date() + timedelta(days=3)
    midnight = datetime.combine(target, time.min, UTC)
    original = _slot(c, owner, fields, midnight + timedelta(hours=8))
    _booking(c, login(c), original)
    for hour in (9, 10):
        _slot(c, owner, fields, midnight + timedelta(hours=hour))
    params = {"tenant_id": owner["X-Tenant-ID"], "visit_day": target.isoformat(), "limit": 1}
    assert c.get(PATH, params=params).status_code == 200
    with monkeypatch.context() as flags:
        flags.setattr(catalog_finish, "MAX_FINISH_CANDIDATES", 1)
        reply = c.get(PATH, params=params | {"finish_by": "15:00"})
        assert reply.status_code == 503 and reply.json()["code"] == "CATALOG_FINISH_LIMIT"
    monkeypatch.setattr(catalog_finish, "MAX_FINISH_PROVIDER_ROWS", 0)
    reply = c.get(PATH, params=params | {"finish_by": "15:00"})
    assert reply.status_code == 503 and reply.json()["code"] == "CATALOG_FINISH_LIMIT"
    assert c.get(PATH, params=params).status_code == 200
