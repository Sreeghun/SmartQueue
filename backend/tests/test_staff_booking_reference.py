from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.main import app
from app.models import ScheduleBooking

from test_appointment_check_in import appointment, staff_session
from test_customer_reschedule import book, slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture
PATH = "/api/v1/schedule/reception-bookings"


def test_reception_reference_is_exact_private_and_read_only(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids, customer, original, _ = appointment(c)
    later = book(c, customer, slot(c, owner, ids, datetime.now(UTC) + timedelta(days=2)))
    reception = staff_session(c, owner, "receptionist")
    other_owner, other_ids = setup(c)
    other = book(c, login(c), slot(c, other_owner, other_ids, datetime.now(UTC) + timedelta(days=1)))
    token = original["token_number"]
    assert token == other["token_number"]
    params = {"token_number": token}
    response = c.get(PATH, headers=reception, params=params)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    rows = response.json()
    assert len(rows) == 1 and rows[0]["id"] == original["id"]
    assert rows[0]["status"] == "confirmed" and rows[0]["version"] == original["version"]
    assert "dependent" not in rows[0] or rows[0]["dependent"] is None
    assert {item["id"] for item in c.get(PATH, headers=owner).json()} == {original["id"], later["id"]}
    assert c.get(PATH, headers=other_owner, params=params).json()[0]["id"] == other["id"]
    assert c.get(PATH, headers=reception | {"X-Tenant-ID": other_owner["X-Tenant-ID"]},
                 params=params).status_code in {403, 404}
    assert c.get(PATH, headers=customer | {"X-Tenant-ID": owner["X-Tenant-ID"]},
                 params=params).status_code in {403, 404}
    assert c.get(PATH, params=params).status_code == 401
    assert c.get(PATH, headers=reception, params={"token_number": 123456}).json() == []
    for invalid in ("0", "-1", "abc", "9007199254740992"):
        assert c.get(PATH, headers=reception, params={"token_number": invalid}).status_code == 422


def test_lookup_finds_booking_older_than_recent_page(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _, _, original, _ = appointment(c)
    with Session(app.state.engine) as db:
        old = db.get(ScheduleBooking, UUID(original["id"]))
        assert old is not None
        # Synthetic past cancellations on this slot fill the recent page only.
        db.add_all([
            ScheduleBooking(
                tenant_id=old.tenant_id, slot_id=old.slot_id, actor_id=old.actor_id,
                source="reception", idempotency_key=uuid4().hex, request_hash="0" * 64,
                token_number=old.token_number + offset, status="cancelled",
                created_at=old.created_at + timedelta(seconds=offset),
            )
            for offset in range(1, 101)
        ])
        db.commit()
    recent = c.get(PATH, headers=owner)
    assert recent.status_code == 200, recent.text
    assert len(recent.json()) == 100 and original["id"] not in {row["id"] for row in recent.json()}
    lookup = c.get(PATH, headers=owner, params={"token_number": original["token_number"]})
    assert lookup.status_code == 200, lookup.text
    assert [row["id"] for row in lookup.json()] == [original["id"]]
