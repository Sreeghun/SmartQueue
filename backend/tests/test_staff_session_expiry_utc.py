"""Verify staff session expiry on actual bearer and cookie routes under PostgreSQL."""
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text, update
from sqlalchemy.orm import Session

from app.main import app
from app.models import AccessSession, OtpChallenge, User

from test_schedule_api import schedule_client as booking_fixture

schedule_client = booking_fixture


@pytest.mark.parametrize("zone", ["UTC", "Asia/Kolkata"])
def test_staff_active_session_expiry_is_utc_on_both_channels(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch, zone: str,
) -> None:
    monkeypatch.setenv("PGOPTIONS", "-c timezone=" + zone)
    client: TestClient = request.getfixturevalue("schedule_client")
    identity = {"channel": "email", "identifier": f"staff-expiry-{uuid4().hex}@example.com"}
    register = client.post("/api/v1/auth/register", json=identity)
    assert register.status_code == 202, register.text
    issued_native = client.post("/api/v1/auth/verify-otp", json={
        "challenge_id": register.json()["challenge_id"], "code": "640625",
    })
    assert issued_native.status_code == 200, issued_native.text
    native = {"Authorization": "Bearer " + issued_native.json()["access_token"]}
    tenant = client.post("/api/v1/tenants", headers=native, json={
        "name": "Test studio", "slug": f"staff-expiry-{uuid4().hex}",
        "category": "salon", "timezone": "Asia/Kolkata",
    })
    assert tenant.status_code == 201, tenant.text

    # Age this consumed fixture only, preserving the live auth cooldown.
    user_id = UUID(issued_native.json()["user_id"])
    with Session(app.state.engine) as db:
        assert db.scalar(text("SHOW TIME ZONE")) == zone
        user = db.get(User, user_id)
        assert user is not None
        db.execute(update(OtpChallenge).where(OtpChallenge.identity_digest == user.identity_digest).values(
            created_at=datetime.now(UTC) - timedelta(minutes=2),
        ))
        db.commit()

    login = client.post("/api/v1/auth/login", json=identity)
    assert login.status_code == 202, login.text
    browser_headers = {"Origin": "https://winterfell.test", "X-Winterfell-Web": "1"}
    issued_web = client.post("/api/v1/auth/web/verify-otp", headers=browser_headers, json={
        "challenge_id": login.json()["challenge_id"], "code": "640625",
    })
    assert issued_web.status_code == 200, issued_web.text
    cookie = issued_web.headers["set-cookie"]
    assert "httponly" in cookie.lower() and "samesite=strict" in cookie.lower()
    browser = browser_headers | {"Cookie": cookie.split(";", 1)[0],
                                 "X-Winterfell-Session": issued_web.json()["session_id"]}
    assert issued_web.json()["can_use_operations"] is True
    assert issued_web.json()["can_use_queue"] is True
    restored = client.get("/api/v1/auth/web/session", headers=browser)
    assert restored.status_code == 200, restored.text
    assert restored.json() == issued_web.json()

    native_list = client.get("/api/v1/auth/sessions", headers=native)
    web_list = client.get("/api/v1/auth/web/sessions", headers=browser)
    assert native_list.status_code == web_list.status_code == 200
    rows_by_channel = [response.json() for response in (native_list, web_list)]
    with Session(app.state.engine) as db:
        expected = {str(row.id): row.expires_at for row in db.scalars(
            select(AccessSession).where(AccessSession.user_id == user_id),
        )}
    assert len(expected) == 2
    assert rows_by_channel[0][0]["session_id"] != rows_by_channel[1][0]["session_id"]
    assert rows_by_channel[1][0]["session_id"] == issued_web.json()["session_id"]
    for rows in rows_by_channel:
        assert set(row["session_id"] for row in rows) == set(expected)
        assert [row["current"] for row in rows] == [True, False]
        for row in rows:
            assert set(row) == {"session_id", "created_at", "expires_at", "current"}
            assert row["expires_at"].endswith("Z")
            assert datetime.fromisoformat(row["expires_at"]) == expected[row["session_id"]]
