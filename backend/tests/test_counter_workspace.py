"""Assigned station views never inherit general reservations access."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from test_schedule_api import schedule_client as booking_fixture
from test_schedule_api import setup

schedule_client = booking_fixture


def test_counter_workspace_shows_only_assignments_and_loses_access_on_revocation(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    web = {"Origin": "https://winterfell.test", "X-Winterfell-Web": "1"}
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC" if now.hour < 20 else "Pacific/Honolulu")
    other, _ = setup(c)
    address = {"channel": "email", "identifier": f"qa+{uuid4().hex}@example.com"}
    invite = c.post("/api/v1/staff/invitations", headers=owner, json=address | {"role": "counter_staff"})
    assert invite.status_code == 201, invite.text
    challenge = c.post("/api/v1/auth/register", json=address)
    assert challenge.status_code == 202, challenge.text
    proof = {"challenge_id": challenge.json()["challenge_id"], "code": "640625"}
    verified = c.post("/api/v1/auth/web/verify-otp", json=proof, headers=web)
    assert verified.status_code == 200, verified.text
    session = verified.json()
    member = session["user_id"]
    staff = web | {"Cookie": verified.headers["set-cookie"].split(";", 1)[0],
        "X-Winterfell-Session": session["session_id"], "X-Tenant-ID": owner["X-Tenant-ID"]}
    # The browser accepts an invitation with its session-bound cookie.
    accepted = c.post(f"/api/v1/account/invitations/{invite.json()['id']}/accept", headers=staff)
    assert accepted.status_code == 200, accepted.text
    capabilities = c.get("/api/v1/auth/web/session", headers=staff).json()
    assert capabilities["can_use_queue"] and not capabilities["can_use_operations"]

    def create(path: str, payload: dict) -> dict:
        response = c.post(path, json=payload, headers=owner | {"Idempotency-Key": uuid4().hex})
        assert response.status_code == 201, response.text
        return response.json()

    base = "/api/v1/queue"
    own = create(base+"/counters", {"name": "Assigned station", "service_id": ids["service_id"]})
    hidden = create(base+"/counters", {"name": "Unassigned station", "service_id": ids["service_id"]})
    lane = create(base+"/sessions", {"service_id": ids["service_id"]})
    lane_path = base+f"/sessions/{lane['id']}"
    token = create(lane_path+"/tokens", {})
    reserve = create("/api/v1/schedule/slots", ids | {
        "starts_at": (now + timedelta(minutes=30)).isoformat(), "allocation": "walk_in", "buffer_min": 0,
    })
    view = base+"/my-counters"
    assert c.get(view, headers=staff).json() == []
    assert c.get(lane_path+"/dispatch-options", headers=staff).status_code == 404
    assignment = base+f"/counters/{own['id']}/assignments/{member}"
    assert c.put(assignment, headers=owner, json={"assigned": True}).status_code == 200
    result = c.get(view, headers=staff)
    assert result.status_code == 200, result.text
    assert result.json() == [{"id": own["id"], "name": "Assigned station", "service": "Synthetic service",
        "session_id": lane["id"], "session_status": "open", "waiting": 1, "active": None,
        "next_token": {"id": token["id"], "number": token["token_number"], "version": token["version"]}}]
    assert c.get(view, headers=other).json() == []
    assert c.get("/api/v1/schedule/queue", headers=staff).status_code == 403
    command = {"slot_id": reserve["id"], "expected_token_id": token["id"], "expected_version": token["version"]}
    h = staff | {"Idempotency-Key": uuid4().hex}
    assert c.post(lane_path+"/call-next", headers=h, json=command | {"counter_id": hidden["id"]}).status_code == 403
    called = c.post(lane_path+"/call-next", headers=h, json=command | {"counter_id": own["id"]})
    assert called.status_code == 201, called.text
    booking = called.json()["id"]
    active = c.get(view, headers=staff).json()[0]["active"]
    assert active["id"] == booking and active["status"] == "checked_in"
    assert not active["call_repeated"]
    assert set(active) == {"id", "number", "version", "status", "starts_at", "call_repeated", "call_held"}
    transition = f"/api/v1/schedule/reception-bookings/{booking}"
    body = {"action": "recall", "expected_version": 1}
    assert c.patch(transition, headers=other, json=body).status_code == 404
    assert c.patch(transition, headers=owner, json=body).status_code == 403
    with ThreadPoolExecutor(max_workers=2) as pool:
        repeats = list(pool.map(lambda _: c.patch(transition, headers=staff, json=body), range(2)))
    assert sorted(r.status_code for r in repeats) == [200, 409]
    repeated = next(r.json() for r in repeats if r.status_code == 200)
    assert repeated == called.json() | {"version": 2}
    assert c.get(view, headers=staff).json()[0]["active"] == active | {"call_repeated": True, "version": 2}
    assert c.patch(transition, headers=staff, json=body | {"expected_version": 2}).json()[
        "code"] == "CALL_ALREADY_REPEATED"
    assert c.put(assignment, headers=owner, json={"assigned": False}).status_code == 200
    assert c.get(view, headers=staff).json() == []
    assert c.patch(transition, headers=staff, json={"action": "cancel", "expected_version": 2}).status_code == 403
    assert c.patch(transition, headers=owner, json={"action": "cancel", "expected_version": 2}).status_code == 200
    revoked = c.post(f"/api/v1/staff/members/{member}/revoke", headers=owner)
    assert revoked.status_code == 200, revoked.text
    assert c.get(view, headers=staff).status_code == 404
