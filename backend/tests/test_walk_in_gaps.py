from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture

SLOTS = "/api/v1/schedule/slots"
PREVIEW = "/api/v1/schedule/walk-in-gap-preview"


def test_walk_in_window_respects_booked_buffer_and_rechecks_on_save(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    other, _ = setup(c, timezone="UTC")
    receptionist = _member(c, owner, "receptionist")
    counter = _member(c, owner, "counter_staff")
    customer = login(c)
    start = (datetime.now(UTC) + timedelta(days=1)).replace(hour=10, minute=0, second=0, microsecond=0)
    end = start + timedelta(hours=2)
    appointment = c.post(SLOTS, headers=owner, json=ids | {
        "starts_at": (start + timedelta(minutes=20)).isoformat(), "published": True, "buffer_min": 10,
    })
    assert appointment.status_code == 201, appointment.text
    booking = c.post("/api/v1/schedule/bookings", headers=customer | {"Idempotency-Key": "gap-booking"},
                     json={"slot_id": appointment.json()["id"]})
    assert booking.status_code == 201, booking.text
    payload = ids | {"window_start": start.isoformat(), "window_end": end.isoformat(), "buffer_min": 5}
    assert c.post(PREVIEW, headers=other, json=payload).status_code == 404
    assert c.post(PREVIEW, headers=counter, json=payload).status_code == 403
    bad_end = start + timedelta(hours=9)
    assert c.post(PREVIEW, headers=owner, json=payload | {"window_end": bad_end.isoformat()}).status_code == 422
    no_room = c.post(PREVIEW, headers=owner, json=payload | {
        "window_end": (start + timedelta(minutes=80)).isoformat(),
    })
    assert no_room.json() == {"state": "no_fit", "starts_at": None, "ends_at": None}
    result = c.post(PREVIEW, headers=receptionist, json=payload)
    assert result.status_code == 200 and "no-store" in result.headers["Cache-Control"]
    proposed = result.json()
    assert proposed["state"] == "candidate"
    assert datetime.fromisoformat(proposed["starts_at"]) == start + timedelta(hours=1)
    assert datetime.fromisoformat(proposed["ends_at"]) == start + timedelta(minutes=95)
    current_slots = c.get(SLOTS, headers=owner, params={"day": start.date().isoformat()}).json()
    assert [item["id"] for item in current_slots] == [appointment.json()["id"]]
    # A staff save always goes through the authoritative overlap check again.
    competing = c.post(SLOTS, headers=owner, json=ids | {
        "starts_at": proposed["starts_at"], "allocation": "appointment", "buffer_min": 0,
    })
    assert competing.status_code == 201, competing.text
    conflict = c.post(SLOTS, headers=owner, json=ids | {
        "starts_at": proposed["starts_at"], "allocation": "walk_in", "buffer_min": 5,
    })
    assert conflict.status_code == 409 and conflict.json()["code"] == "OVERLAPPING_SLOT"
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == [booking.json()]
