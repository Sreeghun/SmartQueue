"""Core-platform acceptance: identity-bound staff access and private customer data."""
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import text

from app.main import app
from app.discovery_api import FavoriteInput, ProfileInput, RatingInput
from app.staff_api import Invite
from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_invitation_and_rating_input_are_strict() -> None:
    assert Invite(channel="email", identifier="Example@EXAMPLE.COM", role="manager").identifier == "example@example.com"
    assert Invite(channel="email", identifier="station@example.com", role="counter_staff").role == "counter_staff"
    for invalid in ("owner", "super_admin", "customer"):
        with pytest.raises(ValidationError):
            Invite.model_validate({"channel": "email", "identifier": "x@example.com", "role": invalid})
    for invalid in (True, "5", 0, 6):
        with pytest.raises(ValidationError):
            RatingInput.model_validate({"stars": invalid})
    with pytest.raises(ValidationError):
        FavoriteInput.model_validate({"saved": "true"})
    with pytest.raises(ValidationError):
        ProfileInput.model_validate({"description": "test", "locality": "test", "verified": True})


def test_staff_invitation_acceptance_is_identity_bound_and_revocable(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _ = setup(c)
    outsider = login(c)
    tenant = owner["X-Tenant-ID"]
    target = f"qa+{uuid4().hex}@example.com"
    path = "/api/v1/staff/invitations"
    payload = {"channel": "email", "identifier": target, "role": "receptionist"}
    assert c.post(path, headers=outsider | {"X-Tenant-ID": tenant}, json=payload).status_code == 404
    assert c.post(path, headers=owner, json=payload | {"role": "owner"}).status_code == 422
    response = c.post(path, headers=owner, json=payload)
    assert response.status_code == 201, response.text
    inv = response.json()["id"]
    assert "identity_digest" not in response.json() and "identifier" not in response.json()
    assert c.post(path, headers=owner, json=payload).status_code == 409
    assert c.get("/api/v1/account/invitations", headers=outsider).json() == []
    accept = f"/api/v1/account/invitations/{inv}/accept"
    assert c.post(accept, headers=outsider).status_code == 404
    challenge = c.post("/api/v1/auth/register", json={"channel": "email", "identifier": target})
    assert challenge.status_code == 202, challenge.text
    issued = c.post("/api/v1/auth/verify-otp", json={"challenge_id": challenge.json()["challenge_id"], "code": "640625"})
    assert issued.status_code == 200, issued.text
    staff = {"Authorization": "Bearer " + issued.json()["access_token"], "X-Tenant-ID": tenant}
    assert c.get("/api/v1/services", headers=staff).status_code == 404
    assert c.get("/api/v1/account/invitations", headers=staff).json()[0]["id"] == inv
    assert c.post(accept, headers=staff).status_code == 200
    assert c.post(accept, headers=staff).status_code == 409
    assert c.get("/api/v1/services", headers=staff).status_code == 200
    assert c.get("/api/v1/staff/members", headers=staff).status_code == 403
    members = c.get("/api/v1/staff/members", headers=owner).json()
    owner_id = next(m["user_id"] for m in members if m["role"] == "owner")
    staff_id = next(m["user_id"] for m in members if m["role"] == "receptionist")
    assert c.post(f"/api/v1/staff/members/{owner_id}/revoke", headers=owner).status_code == 403
    assert c.post(f"/api/v1/staff/members/{staff_id}/revoke", headers=owner).status_code == 200
    assert c.get("/api/v1/services", headers=staff).status_code == 404
    assert {r["action"] for r in c.get("/api/v1/staff/audit", headers=owner).json()} >= {
        "staff_invited", "staff_accepted", "staff_revoked"}


def test_recurring_revision_and_calendar_pages(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    outsider = login(c)
    tomorrow = datetime.now(ZoneInfo("Asia/Kolkata")).date() + timedelta(days=1)
    policy = {"first_date": tomorrow.isoformat(), "opens": "09:00", "closes": "12:00",
              "weekdays": list(range(7)), "horizon_days": 7, "buffer_min": 0, "walk_in_every": 0}
    create = c.post("/api/v1/schedule/recurring", headers=owner, json=ids | policy)
    assert create.status_code == 201, create.text
    rule = "/api/v1/schedule/recurring/" + create.json()["id"]
    slots = "/api/v1/schedule/slots"
    params = {"day": tomorrow.isoformat()}
    previous = c.get(slots, headers=owner, params=params).json()
    assert len(previous) > 1
    first = c.get(slots, headers=owner, params=params | {"limit": 1}).json()
    second = c.get(slots, headers=owner, params=params | {"limit": 1, "offset": 1}).json()
    assert first[0]["id"] != second[0]["id"]
    assert c.get(slots, headers=owner, params={"limit": 101}).status_code == 422
    assert c.get(slots, headers=outsider | {"X-Tenant-ID": owner["X-Tenant-ID"]}, params=params).status_code == 404
    assert c.post(rule + "/stop", headers=owner).json()["active"] is False
    revised = c.patch(rule, headers=owner, json=policy | {"closes": "13:00"})
    assert revised.status_code == 200, revised.text
    assert revised.json()["active"] is False
    assert c.get(slots, headers=owner, params=params).json()[0]["id"] == previous[0]["id"]
    resumed = c.post(rule + "/resume", headers=owner)
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["active"] is True
    assert {s["id"] for s in previous} <= {s["id"] for s in c.get(slots, headers=owner, params=params).json()}


def test_public_profile_private_favorites_and_verified_rating(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    customer = login(c)
    outsider = login(c)
    tenant = owner["X-Tenant-ID"]
    public = f"/api/v1/businesses/{tenant}/profile"
    assert c.get(public).json()["rating"] is None
    assert c.post("/api/v1/businesses/profile", headers=outsider | {"X-Tenant-ID": tenant},
                  json={"description": "test", "locality": "test"}).status_code == 404
    assert c.post("/api/v1/businesses/profile", headers=owner,
                  json={"description": "Synthetic service center", "locality": "Demo locality"}).status_code == 200
    assert c.get(public).json()["locality"] == "Demo locality"
    favorite = f"/api/v1/account/favorites/{tenant}"
    for _ in range(2):
        assert c.post(favorite, headers=customer, json={"saved": True}).status_code == 200
    assert len(c.get("/api/v1/account/favorites", headers=customer).json()) == 1
    assert c.get("/api/v1/account/favorites", headers=outsider).json() == []
    slot = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": (datetime.now(UTC) + timedelta(hours=2)).isoformat(), "published": True})
    assert slot.status_code == 201, slot.text
    booked = c.post("/api/v1/schedule/bookings", headers=customer | {"Idempotency-Key": uuid4().hex},
                    json={"slot_id": slot.json()["id"]})
    assert booked.status_code == 201, booked.text
    bid = booked.json()["id"]
    rating = f"/api/v1/account/ratings/{bid}"
    assert c.post(rating, headers=customer, json={"stars": 5}).status_code == 404
    # Synthetic test setup only: mark an owned reservation completed; existing lifecycle tests
    # exercise the actual transitions separately.
    with app.state.engine.begin() as conn:
        conn.execute(text("UPDATE schedule_bookings SET status='completed' WHERE id=:id"), {"id": UUID(bid)})
    assert c.post(rating, headers=outsider, json={"stars": 5}).status_code == 404
    assert c.post(rating, headers=customer, json={"stars": 5}).status_code == 200
    assert c.post(rating, headers=customer, json={"stars": 4}).status_code == 200
    assert c.get(public).json()["rating_count"] == 1
    assert c.get(public).json()["rating"] == 4
    assert c.post(favorite, headers=customer, json={"saved": False}).status_code == 200
    assert c.get("/api/v1/account/favorites", headers=customer).json() == []
