"""Customer rescheduling against the isolated PostgreSQL scheduling fixture."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture
SCHEDULE = "/api/v1/schedule"


def key(headers: dict[str, str]) -> dict[str, str]:
    return headers | {"Idempotency-Key": uuid4().hex}


def slot(c: TestClient, owner: dict[str, str], ids: dict[str, str], start: datetime) -> str:
    response = c.post(f"{SCHEDULE}/slots", headers=owner,
                      json=ids | {"starts_at": start.isoformat(), "published": True, "buffer_min": 0})
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


def book(c: TestClient, customer: dict[str, str], slot_id: str) -> dict:
    response = c.post(f"{SCHEDULE}/bookings", headers=key(customer), json={"slot_id": slot_id})
    assert response.status_code == 201, response.text
    return dict(response.json())


def test_reschedule_preserves_old_booking_on_conflict_and_replays_once(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    foreign_owner, foreign_ids = setup(c)
    customer, outsider = login(c), login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    old_slot, taken_slot, new_slot = (slot(c, owner, ids, start + timedelta(hours=i)) for i in range(3))
    foreign_slot = slot(c, foreign_owner, foreign_ids, start)
    deadline = start + timedelta(hours=4)
    booked = c.post(f"{SCHEDULE}/bookings", headers=key(customer),
                    json={"slot_id": old_slot, "deadline": deadline.isoformat()})
    assert booked.status_code == 201, booked.text
    original = booked.json()
    book(c, outsider, taken_slot)
    path = f"{SCHEDULE}/bookings/{original['id']}/reschedule"
    body = {"slot_id": new_slot, "expected_version": original["version"]}
    assert c.post(path, headers=key(outsider), json=body).status_code == 404
    assert c.post(path, headers=key(customer), json=body | {"slot_id": foreign_slot}).status_code == 404
    assert c.post(path, headers=key(customer), json=body | {"expected_version": 2}).json()["code"] == "STALE_VERSION"
    assert c.post(path, headers=key(customer), json=body | {"slot_id": taken_slot}).json()["code"] == "SLOT_UNAVAILABLE"
    bad_deadline = body | {"deadline": (start + timedelta(hours=1)).isoformat()}
    assert c.post(path, headers=key(customer), json=bad_deadline).json()["code"] == "INVALID_DEADLINE"
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json() == [original]
    assert c.post(f"{SCHEDULE}/bookings", headers=key(outsider), json={"slot_id": old_slot}).status_code == 409

    headers = key(customer)
    invalid_consent = c.post(path, headers=headers, json=body | {"accept_risk": "true"})
    assert invalid_consent.status_code == 422, invalid_consent.text
    assert c.get(f"{SCHEDULE}/bookings", headers=customer).json() == [original]
    moved = c.post(path, headers=headers, json=body)
    assert moved.status_code == 201, moved.text
    new = moved.json()
    assert new["slot"]["id"] == new_slot
    assert datetime.fromisoformat(new["deadline"]) == deadline
    assert new["token_number"] != original["token_number"]
    assert c.post(path, headers=headers, json=body).json()["id"] == new["id"]
    assert c.post(path, headers=headers, json=body | {"accept_risk": True}).json()["code"] == "IDEMPOTENCY_CONFLICT"
    assert c.post(path, headers=headers, json=body | {"deadline": None}).json()["code"] == "IDEMPOTENCY_CONFLICT"
    mine = {b["id"]: b for b in c.get(f"{SCHEDULE}/bookings", headers=customer).json()}
    assert set(mine) == {original["id"], new["id"]}
    assert mine[original["id"]]["status"] == "cancelled"
    assert mine[original["id"]]["slot"]["starts_at"] == original["slot"]["starts_at"]
    assert mine[new["id"]]["status"] == "confirmed"
    events = c.get(f"{SCHEDULE}/events", headers=owner).json()["events"]
    assert [row["action"] for row in events if row["action"].startswith("rescheduled_")] == [
        "rescheduled_from", "rescheduled_to",
    ]


def test_concurrent_moves_cannot_create_two_replacements(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    start = datetime.now(UTC) + timedelta(days=2)
    old_slot, first, second = (slot(c, owner, ids, start + timedelta(hours=i)) for i in range(3))
    original = book(c, customer, old_slot)
    path = f"{SCHEDULE}/bookings/{original['id']}/reschedule"

    def attempt(slot_id: str) -> int:
        return c.post(path, headers=key(customer), json={
            "slot_id": slot_id, "expected_version": original["version"],
        }).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sorted(executor.map(attempt, (first, second))) == [201, 409]
    mine = c.get(f"{SCHEDULE}/bookings", headers=customer).json()
    assert sorted(row["status"] for row in mine) == ["cancelled", "confirmed"]
