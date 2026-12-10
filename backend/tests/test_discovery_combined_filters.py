"""Combined public discovery filters rank only eligible business-local availability."""
from datetime import UTC, datetime, time, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from test_appointment_recovery import _slot
from test_locations import _branch
from test_schedule_api import schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture


def test_catalog_combines_locality_budget_branch_and_finish_before_global_limit(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    day = datetime.now(zone).date() + timedelta(days=3)
    start = datetime.combine(day, time(9), zone).astimezone(UTC)
    locality = f"Combined {uuid4().hex}"

    def business(place: str) -> tuple[dict[str, str], dict[str, str]]:
        owner, fields = setup(c, timezone=zone.key)
        response = c.post("/api/v1/businesses/profile", headers=owner,
                          json={"locality": place, "description": "Synthetic profile"})
        assert response.status_code == 200, response.text
        return owner, fields

    def service(owner: dict[str, str], price: int | None) -> str:
        response = c.post("/api/v1/services", headers=owner, json={
            "name": "Synthetic haircut", "duration_min": 30, "capacity": 1, "price_minor": price,
        })
        assert response.status_code == 201, response.text
        return str(response.json()["id"])

    elsewhere, other = business("Different locality")
    _slot(c, elsewhere, other | {"service_id": service(elsewhere, 10000)}, start)
    owner, fields = business(locality)
    open_branch = _branch(c, owner, "Open location")
    old_branch = _branch(c, owner, "Earlier archived location")
    affordable = fields | {"service_id": service(owner, 30000), "branch_id": open_branch["id"]}
    _slot(c, owner, affordable | {"branch_id": old_branch["id"]}, start)
    expensive = _slot(c, owner, affordable | {"service_id": service(owner, 30001)}, start + timedelta(hours=1))
    _slot(c, owner, affordable | {"service_id": service(owner, None)}, start + timedelta(hours=2))
    late = _slot(c, owner, affordable, start + timedelta(hours=5), buffer=90)
    another = c.post("/api/v1/schedule/professionals", headers=owner,
                     json={"name": "Second professional", "specialty": "Fixture"})
    assert another.status_code == 201, another.text
    match = _slot(c, owner, affordable | {"professional_id": another.json()["id"]},
                  start + timedelta(hours=5, minutes=30), buffer=0)
    later, later_fields = business(locality)
    later_match = _slot(c, later, later_fields | {"service_id": service(later, 15000)},
                        start + timedelta(hours=5, minutes=45), buffer=0)
    archived = c.patch(f"/api/v1/branches/{old_branch['id']}", headers=owner,
                       json={"expected_version": 1, "active": False})
    assert archived.status_code == 200, archived.text

    path = "/api/v1/schedule/catalog"
    params = {"visit_day": day.isoformat(), "locality": locality.lower(), "service": "HAIR",
              "max_price_minor": 30000, "finish_by": "15:15", "one_per_business": "true", "limit": 1}

    def ids(filters: dict[str, str | int]) -> list[str]:
        result = c.get(path, params=filters)
        assert result.status_code == 200, result.text
        return [str(row["id"]) for row in result.json()]

    assert ids(params) == [str(match)]
    assert ids(params | {"limit": 2}) == [str(match), str(later_match)]
    assert ids(params | {"max_price_minor": 30001}) == [str(expensive)]
    assert ids(params | {"max_price_minor": 29999}) == [str(later_match)]
    assert ids({name: value for name, value in params.items() if name != "finish_by"}) == [str(late)]
