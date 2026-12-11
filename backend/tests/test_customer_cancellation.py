"""Customer cancellation and replacement capacity acceptance in disposable PostgreSQL."""
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ScheduleEvent

from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture

SLOTS = "/api/v1/schedule/slots"
BOOKINGS = "/api/v1/schedule/bookings"


def test_replayed_cancellation_preserves_replacement_and_adjacent_appointments(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    customer, replacement = login(c), login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    slots = []
    for offset in (0, 40):
        response = c.post(SLOTS, headers=owner, json=ids | {
            "starts_at": (start + timedelta(minutes=offset)).isoformat(),
            "buffer_min": 10,
            "published": True,
        })
        assert response.status_code == 201, response.text
        slots.append(response.json()["id"])

    def book(headers: dict[str, str], slot: str):
        return c.post(BOOKINGS, headers=headers | {"Idempotency-Key": uuid4().hex}, json={"slot_id": slot})

    original, adjacent = book(customer, slots[0]), book(customer, slots[1])
    assert original.status_code == adjacent.status_code == 201
    assert book(replacement, slots[0]).status_code == 409
    path = f"{BOOKINGS}/{original.json()['id']}"
    payload = {"action": "cancel", "expected_version": original.json()["version"]}
    first = c.patch(path, headers=customer, json=payload)
    assert first.status_code == 200, first.text
    assert first.json()["id"] == original.json()["id"]
    assert first.json()["status"] == "cancelled"
    assert first.json()["version"] == payload["expected_version"] + 1

    rebooked = book(replacement, slots[0])
    assert rebooked.status_code == 201, rebooked.text
    assert rebooked.json()["id"] != original.json()["id"]
    assert rebooked.json()["status"] == "confirmed"
    replay = c.patch(path, headers=customer, json=payload)
    assert replay.status_code == 409, replay.text
    assert replay.json()["code"] == "STALE_VERSION"
    again = c.patch(path, headers=customer, json=payload | {"expected_version": first.json()["version"]})
    assert again.status_code == 409, again.text
    assert again.json()["code"] == "INVALID_TRANSITION"

    for headers, snapshots in ((customer, [first.json(), adjacent.json()]), (replacement, [rebooked.json()])):
        history = c.get(BOOKINGS, headers=headers)
        assert history.status_code == 200, history.text
        assert {row["id"]: (row["slot"]["id"], row["status"], row["version"]) for row in history.json()} == {
            row["id"]: (row["slot"]["id"], row["status"], row["version"]) for row in snapshots
        }
    assert book(login(c), slots[0]).status_code == 409

    with Session(c.app.state.engine) as db:
        events = db.scalars(select(ScheduleEvent).where(
            ScheduleEvent.booking_id == UUID(original.json()["id"]),
            ScheduleEvent.action == "cancel",
        )).all()
        assert [event.version for event in events] == [first.json()["version"]]
