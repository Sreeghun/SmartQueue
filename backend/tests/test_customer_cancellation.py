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


def test_cancelling_during_equipment_fault_does_not_reopen_shared_room_early(
    schedule_client: TestClient,
) -> None:
    from test_customer_reschedule import book, key
    from test_locations import _branch, _resource
    from test_slot_assignments import professional

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    customer, neighbor, replacement = [login(c) for _ in range(3)]
    branch = _branch(c, owner, "Synthetic equipment branch")
    room = _resource(c, owner, branch["id"], "Synthetic shared treatment room")
    next_provider = ids | professional(c, owner, "Second shift professional")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=0, second=0, microsecond=0)
    boundary = start + timedelta(minutes=40)

    def assigned(at: datetime, buffer: int, provider: dict) -> dict:
        response = c.post(SLOTS, headers=owner, json=provider | {
            "branch_id": branch["id"], "resource_id": room["id"],
            "starts_at": at.isoformat(), "buffer_min": buffer, "published": True,
        })
        assert response.status_code == 201, response.text
        return response.json()

    first = assigned(start, 10, ids)
    following = assigned(boundary, 0, next_provider)
    assert datetime.fromisoformat(first["ends_at"]) == datetime.fromisoformat(following["starts_at"]) == boundary
    original = book(c, customer, first["id"])
    unaffected = book(c, neighbor, following["id"])
    fault = f"/api/v1/schedule/disruptions/{uuid4()}"
    response = c.put(fault, headers=owner, json={
        "cause": "equipment_failure", "branch_id": branch["id"], "resource_id": room["id"],
        "blocks_appointments": True, "start_at": start.isoformat(), "end_at": boundary.isoformat(),
    })
    assert response.status_code == 200, response.text
    assert c.get(BOOKINGS, headers=customer).json() == [original]
    cancelled = c.patch(f"{BOOKINGS}/{original['id']}", headers=customer,
                        json={"action": "cancel", "expected_version": original["version"]})
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled", cancelled.text

    def catalog() -> list[str]:
        response = c.get("/api/v1/schedule/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": start.date()})
        assert response.status_code == 200, response.text
        return [visit["id"] for visit in response.json()]

    assert catalog() == []
    checkout = key(replacement)
    body = {"slot_id": first["id"]}
    denied = c.post(BOOKINGS, headers=checkout, json=body)
    assert denied.status_code == 409 and denied.json()["code"] == "SLOT_UNAVAILABLE", denied.text
    assert c.get(BOOKINGS, headers=neighbor).json() == [unaffected]
    restored = c.put(fault + "/resolve", headers=owner)
    assert restored.status_code == 200, restored.text
    assert catalog() == [first["id"]]
    assert c.get(BOOKINGS, headers=replacement).json() == []

    booked = c.post(BOOKINGS, headers=checkout, json=body)
    assert booked.status_code == 201, booked.text
    receipt = booked.json()
    assert receipt["slot"]["id"] == first["id"] and receipt["token_number"] == unaffected["token_number"] + 1
    retry = c.post(BOOKINGS, headers=checkout, json=body)
    assert retry.status_code == 201 and retry.json() == receipt
    assert c.get(BOOKINGS, headers=neighbor).json() == [unaffected]
    history = c.get(BOOKINGS, headers=customer).json()
    assert [(visit["id"], visit["version"], visit["status"]) for visit in history] == [
        (original["id"], original["version"] + 1, "cancelled"),
    ]
