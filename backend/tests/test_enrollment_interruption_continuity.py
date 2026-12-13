"""Synthetic initial authenticator enrollment must not change existing staff access."""

import secrets
from datetime import timedelta
from uuid import UUID

import pyotp
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.privileged_mfa_challenges import challenges
from app.privileged_mfa_store import factors
from test_schedule_api import schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
MFA = "/api/v1/privileged-mfa"
IDENTITY_CODE = "178582"


def test_interrupted_initial_enrollment_leaves_staff_access_until_a_fresh_completion(
    schedule_client, monkeypatch,
):
    c = schedule_client
    owner, _ = setup(c)
    manager = _member(c, owner, "manager")
    roster = "/api/v1/staff/members"
    sessions = "/api/v1/auth/sessions"
    audit = "/api/v1/staff/audit"
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST", "true")
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_IDENTITY_CODE", IDENTITY_CODE)
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_KEY", secrets.token_hex(32))
    monkeypatch.delenv("SMARTQUEUE_MFA_TEST_BACKUP_KEY", raising=False)

    def get(path, actor):
        response = c.get(path, headers=actor)
        assert response.status_code == 200
        return response.json()

    def start():
        begin = c.post(f"{MFA}/challenges", headers=owner, json={"purpose": "enroll"})
        assert begin.status_code == 202
        challenge = begin.json()["challenge_id"]
        identity = c.post(f"{MFA}/identity", headers=owner, json={
            "challenge_id": challenge, "code": IDENTITY_CODE,
        })
        assert identity.status_code == 200
        return challenge, pyotp.TOTP(identity.json()["setup_key"])

    before = get(roster, owner)
    assert {(row["role"], row["status"]) for row in before} == {("owner", "active"), ("manager", "active")}
    owner_id = UUID(next(row["user_id"] for row in before if row["role"] == "owner"))
    owner_sessions, manager_sessions = get(sessions, owner), get(sessions, manager)

    abandoned, old_totp = start()
    assert get(roster, owner) == before
    assert get(sessions, owner) == owner_sessions and get(sessions, manager) == manager_sessions

    with Session(c.app.state.engine) as db, db.begin():
        # Move only this synthetic enrollment's timestamps past its normal
        # expiry and resend window; never edit the staff role or session.
        now = db.scalar(select(func.clock_timestamp()))
        changed = db.execute(update(challenges).where(challenges.c.id == UUID(abandoned)).values(
            created_at=now - timedelta(minutes=6),
            verified_at=now - timedelta(minutes=6) + timedelta(seconds=1),
            expires_at=now - timedelta(minutes=1),
        ))
        assert changed.rowcount == 1
    expired = c.post(f"{MFA}/confirm", headers=owner, json={"challenge_id": abandoned, "code": old_totp.now()})
    assert expired.status_code == 401
    assert get(roster, owner) == before
    assert get(sessions, owner) == owner_sessions and get(sessions, manager) == manager_sessions
    with Session(c.app.state.engine) as db:
        assert db.scalar(select(factors.c.version).where(factors.c.user_id == owner_id)) is None
    assert not any(row["action"] == "privileged_totp_enrolled" for row in get(audit, owner))

    fresh, totp = start()
    assert fresh != abandoned
    confirmed = c.post(f"{MFA}/confirm", headers=owner, json={"challenge_id": fresh, "code": totp.now()})
    assert confirmed.status_code == 200 and confirmed.json() == {"status": "enrolled"}
    assert get(roster, owner) == before
    assert get(sessions, owner) == owner_sessions and get(sessions, manager) == manager_sessions
    assert sum(row["action"] == "privileged_totp_enrolled" for row in get(audit, owner)) == 1
