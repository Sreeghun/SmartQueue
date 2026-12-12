"""A real owner sign-out closes an unfinished synthetic staff removal review."""
import base64
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pyotp
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import insert, select
from sqlalchemy.orm import Session

from app import main
from app.privileged_mfa_adapter import SealedSeeds
from app.privileged_mfa_store import factors, grants
from test_schedule_api import schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
AUTH = "/api/v1/auth"
STAFF = "/api/v1/staff"
APPROVAL = "X-Winterfell-Staff-Approval"


def test_signout_requires_fresh_staff_removal_review_from_surviving_owner_session(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    identity = {"channel": "email", "identifier": f"qa+{uuid4().hex}@example.com"}

    def sign_in(action: str) -> dict:
        challenge = c.post(f"{AUTH}/{action}", json=identity)
        assert challenge.status_code == 202, challenge.text
        result = c.post(f"{AUTH}/verify-otp", json={
            "challenge_id": challenge.json()["challenge_id"], "code": "640625",
        })
        assert result.status_code == 200, result.text
        return {"Authorization": "Bearer " + result.json()["access_token"]}

    class AuthClock(datetime):
        at: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.at.astimezone(tz)

    now = datetime.now(UTC)
    AuthClock.at = now - timedelta(seconds=31)
    monkeypatch.setattr(main, "datetime", AuthClock)
    initiating = sign_in("register")
    tenant = c.post("/api/v1/tenants", headers=initiating, json={
        "name": "Synthetic review business", "slug": f"qa-{uuid4().hex}", "category": "salon", "timezone": "UTC",
    })
    assert tenant.status_code == 201, tenant.text
    tenant_id = tenant.json()["id"]
    initiating["X-Tenant-ID"] = tenant_id
    # Let the ordinary OTP resend wait elapse between the two signed-in devices.
    AuthClock.at = now
    surviving = sign_in("login") | {"X-Tenant-ID": tenant_id}
    _member(c, initiating, "manager")
    _member(c, initiating, "receptionist")
    neighbor, _ = setup(c)
    _member(c, neighbor, "receptionist")

    def read(path: str, headers: dict) -> list[dict]:
        response = c.get(path, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    def current(headers: dict) -> UUID:
        [session_id] = [UUID(row["session_id"]) for row in read(f"{AUTH}/sessions", headers) if row["current"]]
        return session_id

    first_session, second_session = current(initiating), current(surviving)
    assert first_session != second_session
    roster = read(STAFF + "/members", surviving)
    other_roster = read(STAFF + "/members", neighbor)
    other_history = read(STAFF + "/audit", neighbor)
    people = {row["role"]: row["user_id"] for row in roster}
    actor = UUID(people["owner"])
    target = people["manager"]
    revoke = f"{STAFF}/members/{target}/revoke"

    monkeypatch.setenv("SMARTQUEUE_TEST_REQUIRE_STAFF_REVOKE_STEP_UP", "true")
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST", "true")
    seed_key = bytes.fromhex(uuid4().hex + uuid4().hex)
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_KEY", seed_key.hex())
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_STAFF_GRANT_KEY", uuid4().hex + uuid4().hex)
    version = uuid4()
    seed = bytes.fromhex(uuid4().hex + uuid4().hex[:8])
    vault = SealedSeeds("test1", {"test1": seed_key})
    with Session(c.app.state.engine) as db, db.begin():
        db.execute(insert(factors).values(user_id=actor, version=version, sealed_payload=vault.seal(actor, version, seed)))
    clock = datetime.now(UTC)
    totp = pyotp.TOTP(base64.b32encode(seed).decode("ascii"))

    def review(headers: dict, at: datetime) -> dict:
        response = c.post(f"{revoke}-step-up", headers=headers, json={"code": totp.at(at)})
        assert response.status_code == 200, response.text
        assert "no-store" in response.headers["Cache-Control"]
        return headers | {APPROVAL: response.json()["grant"]}

    approved = review(initiating, clock - timedelta(seconds=30))
    history = read(STAFF + "/audit", surviving)

    def owner_grant_sessions() -> list[UUID]:
        with Session(c.app.state.engine) as db:
            return list(db.scalars(select(grants.c.session_id).where(grants.c.user_id == actor,
                                                                    grants.c.tenant_id == UUID(tenant_id))))

    assert owner_grant_sessions() == [first_session]
    signed_out = c.post(f"{AUTH}/logout", headers=initiating)
    assert signed_out.status_code == 200 and signed_out.json() == {"status": "signed_out"}, signed_out.text
    assert [UUID(row["session_id"]) for row in read(f"{AUTH}/sessions", surviving)] == [second_session]
    assert owner_grant_sessions() == []
    # Continue the explicit review from the still-valid session, not the signed-out one.
    blocked = c.post(revoke, headers=surviving | {APPROVAL: approved[APPROVAL]})
    assert blocked.status_code == 403, blocked.text
    assert read(STAFF + "/members", surviving) == roster
    assert read(STAFF + "/audit", surviving) == history
    assert read(STAFF + "/members", neighbor) == other_roster
    assert read(STAFF + "/audit", neighbor) == other_history

    renewed = review(surviving, clock)
    changed = c.post(revoke, headers=renewed)
    assert changed.status_code == 200, changed.text
    assert read(STAFF + "/members", surviving) == [row for row in roster if row["user_id"] != target]
    recorded = read(STAFF + "/audit", surviving)
    assert sum(row["action"] == "staff_revoked" and row["subject_id"] == target for row in recorded) == 1
    assert read(STAFF + "/members", neighbor) == other_roster
    assert read(STAFF + "/audit", neighbor) == other_history
