"""A rating threshold selects eligible published discovery rows before the result limit."""
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.models import ScheduleBooking, VerifiedRating
from test_appointment_recovery import _booking, _slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture


def test_catalog_filters_by_visible_average_before_result_limit(schedule_client: TestClient) -> None:
    c = schedule_client
    customer = login(c)
    local = "Rating fixture " + uuid4().hex
    begin = datetime.now(UTC) + timedelta(days=2)
    slots = []
    for i, scores in enumerate(((), (3,), (5,), (3, 5))):
        owner, fields = setup(c)
        profile = c.post("/api/v1/businesses/profile", headers=owner, json={"description": "", "locality": local})
        assert profile.status_code == 200, profile.text
        start = begin + timedelta(hours=i)
        for j, stars in enumerate(scores):
            past_visit = _slot(c, owner, fields, start - timedelta(days=1) + timedelta(minutes=45 * j))
            booking = _booking(c, customer, past_visit)
            with Session(c.app.state.engine) as db, db.begin():
                db.execute(update(ScheduleBooking).where(ScheduleBooking.id == booking).values(status="completed"))
            rated = c.post(f"/api/v1/account/ratings/{booking}", headers=customer, json={"stars": stars})
            assert rated.status_code == 200, rated.text
            if i == 2:
                with Session(c.app.state.engine) as db, db.begin():
                    db.execute(update(VerifiedRating).where(VerifiedRating.booking_id == booking).values(hidden=True))
        slots.append(str(_slot(c, owner, fields, start)))
    params = {"from_time": begin.isoformat(), "locality": local, "service": "synthetic",
              "one_per_business": "true", "limit": 1}
    url = "/api/v1/schedule/catalog"
    for filter_by, expected in (({}, slots[0]), ({"min_rating": 3}, slots[1]), ({"min_rating": 4}, slots[-1])):
        response = c.get(url, params=params | filter_by)
        assert response.status_code == 200, response.text
        assert [row["id"] for row in response.json()] == [expected]
    assert c.get(url, params=params | {"min_rating": 5}).json() == []
    for invalid in (0, 6, "3.5", "NaN"):
        assert c.get(url, params=params | {"min_rating": invalid}).status_code == 422
