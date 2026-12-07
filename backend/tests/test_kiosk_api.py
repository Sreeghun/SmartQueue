"""Exercise kiosk authorization and the shared walk-in allocator in PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import kiosk_api

from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_kiosk_requires_scoped_authority_and_issues_once(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    other, _ = setup(c)
    customer = login(c)
    slot = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
        "buffer_min": 0, "allocation": "appointment", "published": True,
    })
    assert slot.status_code == 201, slot.text
    booking = c.post("/api/v1/schedule/bookings", headers=customer | {"Idempotency-Key": str(uuid4())},
                     json={"slot_id": slot.json()["id"]})
    assert booking.status_code == 201, booking.text
    lane = c.post("/api/v1/queue/sessions", headers=owner, json={"service_id": ids["service_id"]}).json()
    lane_path = f"/api/v1/queue/sessions/{lane['id']}"
    settings = lane_path + "/kiosk"
    public, check_in = "/api/v1/kiosk", "/api/v1/kiosk/check-in"
    assert c.post(settings).status_code == 401
    assert c.post(settings, headers=other).status_code == 404
    assert c.get(public).status_code == 404
    assert c.get(settings, headers=owner).json() == {"enabled": False, "expires_at": None}
    display = c.post(lane_path + "/display", headers=owner).json()["display_key"]
    assert c.get(public, headers={"Authorization": "Kiosk " + display}).status_code == 404
    grant = c.post(settings, headers=owner)
    assert grant.status_code == 200, grant.text
    assert grant.headers["Cache-Control"] == "no-store"
    key = grant.json()["kiosk_key"]
    auth = {"Authorization": "Kiosk " + key}
    assert c.get(public, headers=auth).json() == {"accepting_walk_ins": True}
    assert "kiosk_key" not in c.get(settings, headers=owner).json()
    assert c.get("/api/v1/waiting-room", headers={"Authorization": "Display " + key}).status_code == 404
    request_key = str(uuid4())
    assert c.post(check_in, headers=auth | {"Idempotency-Key": "not-a-uuid"}, json={}).status_code == 422
    access = auth | {"Idempotency-Key": request_key, "X-Tenant-ID": other["X-Tenant-ID"]}
    assert c.post(check_in, headers=access, json={"name": "disallowed", "tenant_id": other["X-Tenant-ID"]}).status_code == 422
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: c.post(check_in, headers=access, json={}), range(4)))
    assert [r.status_code for r in results] == [201, 201, 201, 201]
    tickets = [r.json() for r in results]
    assert all(row == tickets[0] for row in tickets)
    assert set(tickets[0]) == {"token_number", "business_date", "reference"}
    assert tickets[0]["business_date"] == lane["business_date"]
    waiting = c.get(lane_path + "/tokens", headers=owner).json()
    assert [entry["token_number"] for entry in waiting] == [tickets[0]["token_number"]]
    assert c.post(lane_path + "/tokens", headers=owner | {"Idempotency-Key": "kiosk:" + uuid4().hex},
                  json={}).status_code == 422
    staff = c.post(lane_path + "/tokens", headers=owner | {"Idempotency-Key": request_key}, json={})
    assert staff.status_code == 201, staff.text
    assert staff.json()["token_number"] == tickets[0]["token_number"] + 1
    bookings = c.get("/api/v1/schedule/bookings", headers=customer).json()
    assert [(item["id"], item["status"]) for item in bookings] == [(booking.json()["id"], "confirmed")]

    paused = c.patch(lane_path, headers=owner, json={"action": "pause", "expected_version": 1})
    assert paused.status_code == 200, paused.text
    assert c.get(public, headers=auth).json() == {"accepting_walk_ins": False}
    assert c.post(check_in, headers=access, json={}).json() == tickets[0]
    assert c.post(check_in, headers=auth | {"Idempotency-Key": str(uuid4())}, json={}).status_code == 409
    rotated = c.post(settings, headers=owner).json()["kiosk_key"]
    assert rotated != key
    assert c.post(check_in, headers=access, json={}).status_code == 404
    assert c.delete(settings, headers=other).status_code == 404
    assert c.delete(settings, headers=owner).json()["enabled"] is False
    assert c.get(public, headers={"Authorization": "Kiosk " + rotated}).status_code == 404


def test_kiosk_quota_is_persistent_and_links_expire(schedule_client: TestClient,
                                                   monkeypatch: pytest.MonkeyPatch) -> None:
    c = schedule_client
    owner, ids = setup(c)
    lane = c.post("/api/v1/queue/sessions", headers=owner, json={"service_id": ids["service_id"]}).json()
    settings = f"/api/v1/queue/sessions/{lane['id']}/kiosk"
    first = c.post(settings, headers=owner).json()["kiosk_key"]
    second = c.post(settings, headers=owner).json()["kiosk_key"]
    assert c.get("/api/v1/kiosk", headers={"Authorization": "Kiosk " + first}).status_code == 404
    auth = {"Authorization": "Kiosk " + second}
    def new_req() -> dict[str, str]:
        return auth | {"Idempotency-Key": str(uuid4())}

    path = "/api/v1/kiosk/check-in"
    base = datetime.now(UTC)

    class SameTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return base.astimezone(tz)

    with monkeypatch.context() as scoped:
        scoped.setattr(kiosk_api, "datetime", SameTime)
        assert c.post(path, headers=new_req(), json={}).status_code == 201
        cooldown = c.post(path, headers=new_req(), json={})
        assert cooldown.status_code == 429
        assert cooldown.headers["Retry-After"] == "2"
        scoped.setattr(kiosk_api, "KIOSK_LIMIT", 1)
        rotated = c.post(settings, headers=owner).json()["kiosk_key"]
        auth["Authorization"] = "Kiosk " + rotated
        assert c.post(path, headers=new_req(), json={}).json()["code"] == "KIOSK_ISSUE_LIMIT"

    class Expired(datetime):
        @classmethod
        def now(cls, tz=None):
            return (base + timedelta(hours=9)).astimezone(tz)

    with monkeypatch.context() as scoped:
        scoped.setattr(kiosk_api, "datetime", Expired)
        assert c.get("/api/v1/kiosk", headers=auth).status_code == 404
        assert c.post(path, headers=new_req(), json={}).status_code == 404


def test_kiosk_stops_when_enabling_manager_is_revoked(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    identity = {"channel": "email", "identifier": f"qa+{uuid4().hex}@example.com"}
    invitation = c.post("/api/v1/staff/invitations", headers=owner, json=identity | {"role": "manager"})
    assert invitation.status_code == 201, invitation.text
    challenge = c.post("/api/v1/auth/register", json=identity)
    assert challenge.status_code == 202, challenge.text
    verified = c.post("/api/v1/auth/verify-otp", json={"challenge_id": challenge.json()["challenge_id"],
                                                      "code": "640625"})
    assert verified.status_code == 200, verified.text
    manager = verified.json()
    headers = owner | {"Authorization": "Bearer " + manager["access_token"]}
    accepted = c.post(f"/api/v1/account/invitations/{invitation.json()['id']}/accept", headers=headers)
    assert accepted.status_code == 200, accepted.text
    lane = c.post("/api/v1/queue/sessions", headers=owner, json={"service_id": ids["service_id"]})
    assert lane.status_code == 201, lane.text
    settings = f"/api/v1/queue/sessions/{lane.json()['id']}/kiosk"
    grant = c.post(settings, headers=headers)
    assert grant.status_code == 200, grant.text
    auth = {"Authorization": "Kiosk " + grant.json()["kiosk_key"], "Idempotency-Key": str(uuid4())}
    public = "/api/v1/kiosk/check-in"
    assert c.post(public, headers=auth, json={}).status_code == 201
    revoked = c.post(f"/api/v1/staff/members/{manager['user_id']}/revoke", headers=owner)
    assert revoked.status_code == 200, revoked.text
    assert c.get(settings, headers=owner).json()["enabled"] is False
    assert c.get("/api/v1/kiosk", headers=auth).status_code == 404
    assert c.post(public, headers=auth, json={}).status_code == 404
