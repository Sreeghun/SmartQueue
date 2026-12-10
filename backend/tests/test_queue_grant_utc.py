"""Ensure queue grant management returns stable UTC expiry strings across DB zones."""
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app import kiosk_api, waiting_room_api
from app.main import app

from test_schedule_api import schedule_client as booking_fixture, setup

schedule_client = booking_fixture


@pytest.mark.parametrize("database_zone", ["UTC", "Asia/Kolkata"])
@pytest.mark.parametrize("hour", [9, 21])
def test_management_expiry_normalized_without_changing_lifetime(
    request: pytest.FixtureRequest,
    monkeypatch: pytest.MonkeyPatch,
    database_zone: str,
    hour: int,
) -> None:
    monkeypatch.setenv("PGOPTIONS", "-c timezone=" + database_zone)
    client: TestClient = request.getfixturevalue("schedule_client")
    with app.state.engine.connect() as connection:
        assert connection.scalar(text("SHOW TIME ZONE")) == database_zone

    zone = ZoneInfo("Asia/Kolkata")
    day = datetime.now(zone).date()
    now = datetime.combine(day, time(hour, 30), zone).astimezone(UTC)
    boundary = datetime.combine(day + timedelta(days=1), time.min, zone)
    expected = min(now + timedelta(hours=8), boundary).astimezone(UTC)

    class FixedTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return now.astimezone(tz)

    monkeypatch.setattr(kiosk_api, "datetime", FixedTime)
    monkeypatch.setattr(waiting_room_api, "datetime", FixedTime)
    staff, ids = setup(client, timezone=zone.key)
    lane = client.post("/api/v1/queue/sessions", headers=staff, json={"service_id": ids["service_id"]})
    assert lane.status_code == 201, lane.text
    assert lane.json()["business_date"] == day.isoformat()

    for kind, key, public in (
        ("kiosk", "kiosk_key", "/api/v1/kiosk"),
        ("display", "display_key", "/api/v1/waiting-room"),
    ):
        settings = "/api/v1/queue/sessions/" + lane.json()["id"] + "/" + kind
        started = client.post(settings, headers=staff)
        state = client.get(settings, headers=staff)
        assert started.status_code == state.status_code == 200
        assert started.headers["Cache-Control"] == state.headers["Cache-Control"] == "no-store"
        assert started.json()["enabled"] is state.json()["enabled"] is True
        expiry = started.json()["expires_at"]
        assert expiry.endswith("Z")
        assert expiry == state.json()["expires_at"]
        assert datetime.fromisoformat(expiry) == expected
        assert started.json()[key]
        assert key not in state.json()
        public_view = client.get(public, headers={"Authorization": kind.title() + " " + started.json()[key]})
        assert public_view.status_code == 200
        assert key not in public_view.json()
        assert "expires_at" not in public_view.json()
        disabled = client.delete(settings, headers=staff)
        assert disabled.status_code == 200
        assert disabled.json()["expires_at"] is None
