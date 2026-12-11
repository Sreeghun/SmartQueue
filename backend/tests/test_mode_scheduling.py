"""Verify that operating modes gate new capacity without breaking old promises."""
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_mode_switch_keeps_existing_booking_and_filters_new_capacity(schedule_client: TestClient) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    customer = login(c)
    scoped = f"/api/v1/services/{ids['service_id']}/mode"
    catalog = "/api/v1/schedule/catalog"
    booking_path = "/api/v1/schedule/bookings"
    schedule = "/api/v1/schedule/slots"

    def created(path: str, payload: dict, actor: dict[str, str] = owner) -> dict:
        response = c.post(path, json=payload, headers=actor | {"Idempotency-Key": uuid4().hex})
        assert response.status_code == 201, response.text
        return response.json()

    def slot(start: int, mode: str) -> dict:
        return created(schedule, ids | {"starts_at": (now + timedelta(minutes=start)).isoformat(),
                                        "allocation": mode, "published": mode == "appointment", "buffer_min": 0})

    def switch(mode: str, version: int) -> None:
        result = c.patch(scoped, headers=owner, json={"mode": mode, "expected_version": version})
        assert result.status_code == 200 and result.json()["mode"] == mode, result.text

    reservation = slot(30, "appointment")
    unsold = slot(70, "appointment")
    slot(110, "walk_in")
    retry = customer | {"Idempotency-Key": uuid4().hex}
    booked = c.post(booking_path, headers=retry, json={"slot_id": reservation["id"]})
    assert booked.status_code == 201, booked.text
    assert unsold["id"] in {a["id"] for a in c.get(catalog, params={"tenant_id":owner["X-Tenant-ID"]}).json()}
    counter = created("/api/v1/queue/counters", {"service_id": ids["service_id"], "name": "Test counter"})
    me = next(m["user_id"] for m in c.get("/api/v1/queue/counter-staff", headers=owner).json() if m["role"] == "owner")
    assignment = c.put(f"/api/v1/queue/counters/{counter['id']}/assignments/{me}",
                       headers=owner, json={"assigned": True})
    assert assignment.status_code == 200, assignment.text

    switch("queue_only", 1)
    assert c.get(catalog, params={"tenant_id":owner["X-Tenant-ID"]}).json() == []
    assert c.post(booking_path, headers=customer | {"Idempotency-Key": uuid4().hex},
                  json={"slot_id": unsold["id"]}).status_code == 404
    assert c.post("/api/v1/schedule/reception-bookings", headers=owner | {"Idempotency-Key": uuid4().hex},
                  json={"slot_id": unsold["id"]}).status_code == 409
    assert c.post(booking_path, headers=retry, json={"slot_id": reservation["id"]}).json()["id"] == booked.json()["id"]
    assert c.get(booking_path, headers=customer).json()[0]["status"] == "confirmed"
    future = (now+timedelta(days=2)).date().isoformat()
    generate = ids | {"first_date": future, "last_date": future, "opens": "10:00", "closes": "12:00",
                      "weekdays": list(range(7)), "buffer_min": 0, "walk_in_every": 0}
    out = created(schedule+"/generate", generate)
    assert out["created"] == 4
    rows = c.get(schedule, headers=owner, params={"day":future}).json()
    assert {s["allocation"] for s in rows} == {"walk_in"}

    switch("appointment_only", 2)
    bad = c.post(schedule, headers=owner, json=ids | {
        "starts_at": (now+timedelta(days=4)).isoformat(), "allocation": "walk_in", "published": False,
    })
    assert bad.status_code == 409 and bad.json()["code"] == "SERVICE_MODE_CONFLICT"
    later = (now+timedelta(days=3)).date().isoformat()
    assert created(schedule+"/generate", generate | {
        "first_date":later, "last_date":later, "walk_in_every":1,
    })["created"] == 4
    rows = c.get(schedule, headers=owner, params={"day":later}).json()
    assert {s["allocation"] for s in rows} == {"appointment"}
    assert c.get(booking_path, headers=customer).json()[0]["status"] == "confirmed"

    # Returning to hybrid restores only genuinely unsold appointment capacity.
    # An existing receipt is never reopened or replaced by the mode change.
    switch("hybrid", 3)
    public = c.get(catalog, params={"tenant_id": owner["X-Tenant-ID"]}).json()
    visible_ids = {row["id"] for row in public}
    assert unsold["id"] in visible_ids and reservation["id"] not in visible_ids
    assert c.post(booking_path, headers=retry, json={"slot_id": reservation["id"]}).json() == booked.json()

    second = login(c) | {"Idempotency-Key": uuid4().hex}
    occupied = c.post(booking_path, headers=second, json={"slot_id": reservation["id"]})
    assert occupied.status_code == 409, occupied.text
    assert c.get(booking_path, headers=second).json() == []
    restored = created(booking_path, {"slot_id": unsold["id"]}, second)
    assert restored["id"] != booked.json()["id"] and restored["status"] == "confirmed"
    assert restored["slot"]["id"] == unsold["id"]
    assert c.get(booking_path, headers=customer).json() == [booked.json()]
