from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
RESERVE = "/api/v1/schedule/walk-in-gap-reserve"


def test_authorized_queue_adds_one_reserve_and_keeps_confirmed_appointment(schedule_client: TestClient) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    zone = "UTC" if now.hour < 20 else "Pacific/Honolulu"
    owner, ids = setup(c, timezone=zone)
    foreign, _ = setup(c, timezone=zone)
    reception = _member(c, owner, "receptionist")
    customer = login(c)
    start = now.replace(second=0, microsecond=0) + timedelta(minutes=15)
    end = start + timedelta(hours=2)
    payload = ids | {"window_start": start.isoformat(), "window_end": end.isoformat(),
                     "buffer_min": 5, "confirm_one_reserve": True}
    assert c.post(RESERVE, headers=reception, json=payload).status_code == 403
    assert c.post(RESERVE, headers=foreign, json=payload).status_code == 404
    assert c.post(RESERVE, headers=owner, json=payload | {"confirm_one_reserve": 1}).status_code == 422
    assert c.post(RESERVE, headers=owner, json=payload | {"confirm_one_reserve": False}).status_code == 422
    assert c.post(RESERVE, headers=owner, json=payload).json()["code"] == "QUEUE_RESERVE_NOT_NEEDED"

    counter = c.post("/api/v1/queue/counters", headers=owner, json={
        "name": "Synthetic counter", "service_id": ids["service_id"],
    })
    assert counter.status_code == 201
    counter_id = counter.json()["id"]
    members = c.get("/api/v1/queue/counter-staff", headers=owner).json()
    owner_id = next(row["user_id"] for row in members if row["role"] == "owner")
    assert c.put(f"/api/v1/queue/counters/{counter_id}/assignments/{owner_id}", headers=owner,
                 json={"assigned": True}).status_code == 200
    opened = c.post("/api/v1/queue/sessions", headers=owner, json={"service_id": ids["service_id"]})
    assert opened.status_code == 201
    lane = "/api/v1/queue/sessions/" + opened.json()["id"]
    assert c.post(RESERVE, headers=owner, json=payload).json()["code"] == "QUEUE_RESERVE_NOT_NEEDED"
    issued = c.post(lane + "/tokens", headers=owner | {"Idempotency-Key": "first-gap-token"})
    assert issued.status_code == 201
    original_slot = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": (start + timedelta(minutes=5)).isoformat(), "published": True, "buffer_min": 10,
    })
    assert original_slot.status_code == 201
    original_booking = c.post("/api/v1/schedule/bookings", headers=customer | {"Idempotency-Key": "gap-original"},
                              json={"slot_id": original_slot.json()["id"]})
    assert original_booking.status_code == 201
    short = payload | {"window_end": (start + timedelta(minutes=60)).isoformat()}
    assert c.post(RESERVE, headers=owner, json=short).json()["code"] == "NO_SAFE_WALK_IN_GAP"

    def attempt(_: int):
        return c.post(RESERVE, headers=owner, json=payload)

    with ThreadPoolExecutor(max_workers=2) as workers:
        results = list(workers.map(attempt, range(2)))
    assert sorted(response.status_code for response in results) == [201, 409]
    added = next(response.json() for response in results if response.status_code == 201)
    assert added["allocation"] == "walk_in" and not added["published"]
    assert datetime.fromisoformat(added["starts_at"]) == start + timedelta(minutes=45)
    assert c.get(lane + "/tokens", headers=owner).json() == [issued.json()]
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == [original_booking.json()]
    assert c.post(RESERVE, headers=owner, json=payload).json()["code"] == "QUEUE_RESERVE_NOT_NEEDED"
    audit = c.get("/api/v1/staff/audit", headers=owner).json()
    assert sum(event["action"] == "walk_in_gap_reserved" for event in audit) == 1
