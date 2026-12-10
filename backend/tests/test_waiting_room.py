"""Privacy boundary for public waiting-room tickets in PostgreSQL."""
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import waiting_room_api

from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_waiting_room_grants_are_redacted_tenant_scoped_and_revocable(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    zone = "UTC" if now.hour < 20 else "Pacific/Honolulu"
    owner, ids = setup(c, timezone=zone)
    second, _ = setup(c, timezone=zone)
    customer = login(c)

    def create(path: str, data: dict, headers: dict[str, str] = owner) -> dict:
        r = c.post("/api/v1"+path, headers=headers | {"Idempotency-Key": uuid4().hex}, json=data)
        assert r.status_code == 201, r.text
        return r.json()

    lane = create("/queue/sessions", {"service_id": ids["service_id"]})
    lane_path = f"/api/v1/queue/sessions/{lane['id']}"
    setting = lane_path+"/display"
    public = "/api/v1/waiting-room"
    roster = c.get("/api/v1/queue/counter-staff", headers=owner).json()
    me = next(r["user_id"] for r in roster if r["role"] == "owner")
    counter = create("/queue/counters", {"service_id": ids["service_id"], "name": "Private station label"})
    assert c.put(f"/api/v1/queue/counters/{counter['id']}/assignments/{me}", headers=owner,
                 json={"assigned": True}).status_code == 200
    ticket = create(f"/queue/sessions/{lane['id']}/tokens", {})
    create(f"/queue/sessions/{lane['id']}/tokens", {})
    walk = create("/schedule/slots", ids | {"starts_at": (now + timedelta(minutes=20)).isoformat(),
        "buffer_min": 0, "allocation": "walk_in"})
    appt = create("/schedule/slots", ids | {"starts_at": (now + timedelta(minutes=60)).isoformat(),
        "buffer_min": 0, "allocation": "appointment", "published": True})
    booking = create("/schedule/bookings", {"slot_id": appt["id"]}, customer)
    called = create(f"/queue/sessions/{lane['id']}/call-next", {"counter_id": counter["id"], "slot_id": walk["id"],
        "expected_token_id": ticket["id"], "expected_version": 1})

    assert c.get(setting, headers=owner).json()["enabled"] is False
    assert c.post(setting, headers=second).status_code == 404
    assert c.get(setting, headers=customer | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404
    assert c.get(public, headers=customer).status_code == 404
    grant = c.post(setting, headers=owner)
    assert grant.status_code == 200 and grant.headers["Cache-Control"] == "no-store", grant.text
    key = grant.json()["display_key"]
    access = {"Authorization": "Display "+key, "X-Tenant-ID": second["X-Tenant-ID"]}
    assert grant.json()["stations"] == [{"counter": "Counter 1", "internal_name": "Private station label"}]
    response = c.get(public, headers=access)
    assert response.headers["Cache-Control"] == "no-store" and response.headers["Referrer-Policy"] == "no-referrer"
    assert response.json() == {"tokens": [
        {"token_number": ticket["token_number"], "state": "Called", "counter": "Counter 1"},
    ]}
    assert booking["id"] not in response.text and counter["id"] not in response.text
    assert "Private station label" not in response.text
    action = f"/api/v1/schedule/reception-bookings/{called['id']}"
    recall = c.patch(action, headers=owner, json={"action": "recall", "expected_version": 1})
    assert recall.status_code == 200, recall.text
    assert c.get(public, headers=access).json() == {"tokens": [
        {"token_number": ticket["token_number"], "state": "Called again", "counter": "Counter 1"},
    ]}
    assert c.patch(f"/api/v1/schedule/reception-bookings/{booking['id']}", headers=owner,
                   json={"action": "recall", "expected_version": 1}).status_code == 409
    assert "display_key" not in c.get(setting, headers=owner).text
    new_key = c.post(setting, headers=owner).json()["display_key"]
    assert new_key != key and c.get(public, headers=access).status_code == 404
    new_access = {"Authorization": "Display "+new_key}
    assert c.delete(setting, headers=second).status_code == 404
    assert c.get(public, headers=new_access).status_code == 200
    assert c.delete(setting, headers=owner).json()["enabled"] is False
    assert c.get(public, headers=new_access).status_code == 404

    renewed = c.post(setting, headers=owner).json()
    valid = {"Authorization": "Display "+renewed["display_key"]}
    assert c.get(public, headers=valid).status_code == 200
    class Future(datetime):
        @classmethod
        def now(cls, tz=None):
            return (now + timedelta(hours=9)).astimezone(tz)

    with monkeypatch.context() as scope:
        scope.setattr(waiting_room_api, "datetime", Future)
        assert c.get(public, headers=valid).status_code == 404
    assert c.patch(f"/api/v1/schedule/reception-bookings/{called['id']}", headers=owner,
                   json={"action": "cancel", "expected_version": 2}).status_code == 200
    assert c.get(public, headers=valid).json() == {"tokens": []}
    waiting = c.get(lane_path+"/tokens", headers=owner).json()[0]
    assert c.patch(f"{lane_path}/tokens/{waiting['id']}/cancel", headers=owner,
                   json={"expected_version": waiting["version"]}).status_code == 200
    assert c.patch(lane_path, headers=owner, json={"action": "close", "expected_version": 1}).status_code == 200
    assert c.get(public, headers=valid).status_code == 404
    assert c.get("/api/v1/schedule/bookings", headers=customer).json()[0]["status"] == "confirmed"
