"""Combined public discovery filters rank only eligible business-local availability."""
from datetime import UTC, datetime, time, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.models import ScheduleBooking, VerifiedRating

from test_appointment_recovery import _booking, _slot
from test_locations import _branch
from test_schedule_api import login, schedule_client as schedule_fixture, setup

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


def test_zero_budget_visible_rating_and_business_deadline_compose_across_branches(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    local = f"Same search locality {uuid4().hex}"
    visit_day = datetime.now(UTC).date() + timedelta(days=3)
    midnight = datetime.combine(visit_day, time.min, UTC)
    customer = login(c)

    def rated_branch(tz: str, branch_zone: str, name: str):
        owner, fields = setup(c, timezone=tz)
        profile = c.post("/api/v1/businesses/profile", headers=owner, json={"locality": local, "description": ""})
        assert profile.status_code == 200, profile.text
        branch = c.post("/api/v1/branches", headers=owner, json={"name": name, "timezone": branch_zone})
        assert branch.status_code == 201, branch.text
        fields["branch_id"] = branch.json()["id"]
        booking = _booking(c, customer, _slot(c, owner, fields, midnight - timedelta(days=1)))
        with Session(c.app.state.engine) as db, db.begin():
            db.execute(update(ScheduleBooking).where(ScheduleBooking.id == booking).values(status="completed"))
        rating = c.post(f"/api/v1/account/ratings/{booking}", headers=customer, json={"stars": 5})
        assert rating.status_code == 200, rating.text
        return owner, fields, booking

    def service(owner: dict[str, str], price: int | None) -> str:
        response = c.post("/api/v1/services", headers=owner, json={
            "name": "Fixture consult", "duration_min": 30, "capacity": 1, "price_minor": price,
        })
        assert response.status_code == 201, response.text
        return str(response.json()["id"])

    india, east, india_rating_booking = rated_branch("Asia/Kolkata", "UTC", "East synthetic branch")
    utc, west, _ = rated_branch("UTC", "Asia/Kolkata", "West synthetic branch")
    # The east business calendar already reached visit_day even though its branch's UTC date has not.
    east_start = midnight - timedelta(hours=5, minutes=15)
    professional = c.post("/api/v1/schedule/professionals", headers=india, json={
        "name": "Second fixture specialist", "specialty": "Fixture",
    })
    assert professional.status_code == 201, professional.text
    unlisted = _slot(c, india, east | {
        "service_id": service(india, None), "professional_id": professional.json()["id"],
    }, east_start - timedelta(minutes=15))
    free_east = _slot(c, india, east | {"service_id": service(india, 0)}, east_start, buffer=15)
    free_west = _slot(c, utc, west | {"service_id": service(utc, 0)}, midnight, buffer=15)
    query = {"visit_day": visit_day.isoformat(), "locality": local, "service": "Fixture consult",
             "max_price_minor": 0, "min_rating": 5, "finish_by": "01:00",
             "one_per_business": "true", "limit": 1}

    def results(**changes):
        result = c.get("/api/v1/schedule/catalog", params={key: value for key, value in (query | changes).items() if value is not None})
        assert result.status_code == 200, result.text
        return result.json()

    [first] = results()
    assert first["id"] == str(free_east) and first["price_minor"] == 0
    assert first["branch_name"] == "East synthetic branch" and first["timezone"] == "Asia/Kolkata"
    assert datetime.fromisoformat(first["upper_finish"]) == east_start + timedelta(minutes=45)
    assert [row["id"] for row in results(limit=2)] == [str(free_east), str(free_west)]
    assert [row["id"] for row in results(max_price_minor=None)] == [str(unlisted)]
    assert [row["id"] for row in results(finish_by="00:59")] == [str(free_west)]

    with Session(c.app.state.engine) as db, db.begin():
        db.execute(update(VerifiedRating).where(VerifiedRating.booking_id == india_rating_booking).values(hidden=True))
    assert [row["id"] for row in results()] == [str(free_west)]
