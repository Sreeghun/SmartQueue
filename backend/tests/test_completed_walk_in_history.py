"""Private completed walk-in history uses only the linked booking's real finish."""
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import schedule_api
from app.main import app
from app.models import LiveQueueToken, ScheduleBooking

from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture


def test_only_finished_linked_anonymous_walk_ins_join_combined_history(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 21 else "Pacific/Honolulu")
    customer = login(c)
    other, _ = setup(c)
    receptionist = _member(c, owner, "receptionist")
    counter_staff = _member(c, owner, "counter_staff")

    def create(path: str, data: dict, headers: dict[str, str] = owner) -> dict:
        r = c.post("/api/v1" + path, headers=headers | {"Idempotency-Key": uuid4().hex}, json=data)
        assert r.status_code == 201, r.text
        return r.json()

    lane = create("/queue/sessions", {"service_id": ids["service_id"]})
    path = f"/queue/sessions/{lane['id']}"
    legacy = "/api/v1" + path + "/closed-tickets"
    history = legacy + "?include_completed=true"
    assert c.get(history).status_code == 401
    assert c.get(history, headers=other).status_code == 404
    assert c.get(history, headers=counter_staff).status_code == 403
    assert c.get(history, headers=receptionist).json() == {"items": [], "capped": False}

    roster = c.get("/api/v1/queue/counter-staff", headers=owner).json()
    staff = next(row["user_id"] for row in roster if row["role"] == "owner")
    counter = create("/queue/counters", {"service_id": ids["service_id"], "name": "Fixture station"})
    assert c.put(f"/api/v1/queue/counters/{counter['id']}/assignments/{staff}", headers=owner,
                 json={"assigned": True}).status_code == 200
    reserve = create("/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=10)).isoformat(), "allocation": "walk_in", "buffer_min": 0,
    })
    appointment = create("/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=60)).isoformat(), "allocation": "appointment",
        "buffer_min": 0, "published": True,
    })
    registered = create("/schedule/bookings", {"slot_id": appointment["id"]}, customer)
    token = create(path + "/tokens", {})
    called = create(path + "/call-next", {"counter_id": counter["id"], "slot_id": reserve["id"],
        "expected_token_id": token["id"], "expected_version": token["version"]})
    assert c.get(history, headers=receptionist).json() == {"items": [], "capped": False}
    # Advance only this scheduling fixture to the actual reserved start.
    class ServiceClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return (now + timedelta(minutes=10)).astimezone(tz)

    monkeypatch.setattr(schedule_api, "datetime", ServiceClock)
    action = f"/api/v1/schedule/reception-bookings/{called['id']}"
    started = c.patch(action, headers=owner, json={"action": "start", "expected_version": called["version"]})
    assert started.status_code == 200, started.text
    assert c.get(history, headers=receptionist).json() == {"items": [], "capped": False}
    completed = c.patch(action, headers=owner, json={"action": "complete", "expected_version": started.json()["version"]})
    assert completed.status_code == 200, completed.text
    closed_at = completed.json()["actual_finish"]
    cancelled = create(path + "/tokens", {})
    assert c.patch("/api/v1" + path + f"/tokens/{cancelled['id']}/cancel", headers=receptionist,
                   json={"expected_version": cancelled["version"]}).status_code == 200

    # A separate identified appointment completed at the same instant is not walk-in history.
    # Tests seed only harmless synthetic data; the history cannot consult its customer identity.
    with Session(app.state.engine) as db, db.begin():
        row = db.get(ScheduleBooking, UUID(registered["id"]))
        public_token = db.get(LiveQueueToken, UUID(token["id"]))
        assert row is not None and public_token is not None
        row.status = "completed"
        row.actual_start = now
        row.actual_finish = datetime.fromisoformat(closed_at)

    legacy_body = c.get(legacy, headers=owner).json()
    cancellation, = legacy_body["items"]
    assert cancellation["token_number"] == cancelled["token_number"]
    assert set(cancellation) == {"token_number", "cancelled_at"}
    result = c.get(history, headers=receptionist)
    assert result.status_code == 200, result.text
    assert "no-store" in result.headers["Cache-Control"]
    assert result.json() == {"items": [
        {"token_number": token["token_number"], "status": "completed", "closed_at": closed_at},
        {"token_number": cancelled["token_number"], "status": "cancelled", "closed_at": cancellation["cancelled_at"]},
    ], "capped": False}
    assert c.patch("/api/v1" + path, headers=owner, json={"action": "close", "expected_version": 1}).status_code == 200
    assert c.get(history, headers=receptionist).json() == result.json()
