"""Run the opt-in counter grant against real PostgreSQL, not an MFA mock."""
import base64
import hashlib
import hmac
import secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pyotp
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import insert, update
from sqlalchemy.orm import Session

from app import counter_api
from app.counter_assignment_step_up import FLAG
from app.models import AccessSession
from app.privileged_mfa_adapter import SealedSeeds
from app.privileged_mfa_store import factors
from test_schedule_api import schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
HEADER = "X-Winterfell-Staff-Approval"
BASE = "/api/v1/queue/counters"


def test_counter_assignment_grant_bound_and_atomic(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    another_owner, other_ids = setup(c)
    manager = _member(c, owner, "manager")
    _member(c, owner, "receptionist")
    roster = c.get("/api/v1/staff/members", headers=owner).json()
    users = {entry["role"]: entry["user_id"] for entry in roster}
    member, other = users["receptionist"], users["manager"]
    owner_id = UUID(users["owner"])

    def counter(name, headers=owner, service=ids):
        result = c.post(BASE, headers=headers, json={"service_id": service["service_id"], "name": name})
        assert result.status_code == 201, result.text
        return result.json()["id"]

    first, second = counter("First"), counter("Second")
    foreign = counter("Foreign", another_owner, other_ids)
    put = f"{BASE}/{first}/assignments/{member}"
    issue = put + "/step-up"
    add = {"assigned": True}
    remove = {"assigned": False}
    assert c.post(issue, headers=owner, json={"code": "000000"}).status_code == 404
    assert c.put(put, headers=manager, json=add).status_code == 200
    assert c.put(put, headers=manager, json=remove).status_code == 200
    monkeypatch.setenv(FLAG, "true")
    assert c.put(put, headers=owner, json=add).status_code == 503
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST", "true")
    monkeypatch.setenv("SMARTQUEUE_TEST_REQUIRE_STAFF_REVOKE_STEP_UP", "true")
    seed_key = bytes.fromhex(uuid4().hex + uuid4().hex)
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_KEY", seed_key.hex())
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_STAFF_GRANT_KEY", uuid4().hex + uuid4().hex)
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    assert c.put(put, headers=owner, json=add).status_code == 503
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    assert c.put(put, headers=owner, json=add).json()["code"] == "STAFF_STEP_UP_REQUIRED"
    assert c.put(put, headers=manager, json=remove).status_code == 200
    assert c.post(issue, headers=manager, json={"code": "000000"}).status_code == 403
    assert c.post(f"{BASE}/{foreign}/assignments/{member}/step-up", headers=owner,
                  json={"code": "000000"}).status_code == 404

    version = uuid4()
    synthetic_seed = secrets.token_bytes(20)
    vault = SealedSeeds("test1", {"test1": seed_key})
    second_token = secrets.token_urlsafe(32)
    digest = hmac.new(c.app.state.secret, f"session:{second_token}".encode(), hashlib.sha256).hexdigest()
    with Session(c.app.state.engine) as db, db.begin():
        db.add(AccessSession(id=uuid4(), user_id=owner_id, token_digest=digest,
                             expires_at=datetime.now(UTC) + timedelta(minutes=10)))
        db.execute(insert(factors).values(user_id=owner_id, version=version,
                                        sealed_payload=vault.seal(owner_id, version, synthetic_seed)))
    otp = pyotp.TOTP(base64.b32encode(synthetic_seed).decode("ascii"))
    now = datetime.now(UTC)
    revoke = f"/api/v1/staff/members/{member}/revoke"
    unrelated = c.post(revoke + "-step-up", headers=owner, json={"code": otp.at(now - timedelta(seconds=30))})
    assert unrelated.status_code == 200, unrelated.text
    assert c.put(put, headers=owner | {HEADER: unrelated.json()["grant"]}, json=add).status_code == 403
    approval = c.post(issue, headers=owner, json={"code": otp.at(now)})
    assert approval.status_code == 200, approval.text
    assert "no-store" in approval.headers["Cache-Control"]
    signed = owner | {HEADER: approval.json()["grant"]}
    assert c.post(revoke, headers=signed).status_code == 403
    assert c.put(f"{BASE}/{second}/assignments/{member}", headers=signed, json=add).status_code == 403
    assert c.put(f"{BASE}/{first}/assignments/{other}", headers=signed, json=add).status_code == 403
    assert c.put(put, headers=signed | {"Authorization": "Bearer " + second_token}, json=add).status_code == 403
    assert c.put(f"{BASE}/{foreign}/assignments/{member}", headers=signed | {
        "X-Tenant-ID": another_owner["X-Tenant-ID"],
    }, json=add).status_code == 403

    # A grant does not extend the authenticating session.
    primary_digest = hmac.new(c.app.state.secret, (
        "session:" + owner["Authorization"].removeprefix("Bearer ")
    ).encode(), hashlib.sha256).hexdigest()
    with Session(c.app.state.engine) as db, db.begin():
        expired_session_id = db.scalar(
            update(AccessSession).where(AccessSession.token_digest == primary_digest)
            .values(expires_at=datetime.now(UTC) - timedelta(seconds=1)).returning(AccessSession.id)
        )
        assert expired_session_id is not None
    assert c.put(put, headers=signed, json=add).status_code == 401
    with Session(c.app.state.engine) as db, db.begin():
        db.execute(update(AccessSession).where(AccessSession.id == expired_session_id)
                   .values(expires_at=datetime.now(UTC) + timedelta(minutes=10)))

    original_audit = counter_api.audit

    def failed_audit(*args, **kwargs):
        if args[3] == "counter_assigned":
            raise RuntimeError("Synthetic assignment audit failure")
        return original_audit(*args, **kwargs)

    with monkeypatch.context() as scoped:
        scoped.setattr(counter_api, "audit", failed_audit)
        with pytest.raises(RuntimeError, match="Synthetic assignment audit failure"):
            c.put(put, headers=signed, json=add)

    def assigned():
        return next(row["assigned_user_ids"] for row in c.get(BASE, headers=owner).json() if row["id"] == first)

    assert assigned() == []
    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(lambda _: c.put(put, headers=signed, json=add), range(2)))
    assert sorted(reply.status_code for reply in replies) == [200, 403]
    assert assigned() == [member]
    audit = c.get("/api/v1/staff/audit", headers=owner).json()
    assert sum(row["action"] == "privileged_step_up_used" for row in audit) == 1
    assert c.put(put, headers=manager, json=remove).status_code == 200
    assert c.put(put, headers=signed, json=add).status_code == 403
    assert assigned() == []


def test_expired_counter_grant_preserves_session_and_requires_fresh_approval(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import privileged_step_up

    c = schedule_client
    owner, ids = setup(c)
    _member(c, owner, "receptionist")
    roster = c.get("/api/v1/staff/members", headers=owner).json()
    member = next(row["user_id"] for row in roster if row["role"] == "receptionist")
    created = c.post(BASE, headers=owner, json={"service_id": ids["service_id"], "name": "Synthetic desk"})
    assert created.status_code == 201
    counter_id = created.json()["id"]
    assign = f"{BASE}/{counter_id}/assignments/{member}"
    period = "/api/v1/privileged-mfa"
    identity_code = "178582"  # Synthetic test-only delivery.
    for name, value in {
        FLAG: "true",
        "SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST": "true",
        "SMARTQUEUE_MFA_TEST_KEY": secrets.token_hex(32),
        "SMARTQUEUE_MFA_TEST_STAFF_GRANT_KEY": secrets.token_hex(32),
        "SMARTQUEUE_MFA_TEST_IDENTITY_CODE": identity_code,
    }.items():
        monkeypatch.setenv(name, value)
    monkeypatch.delenv("SMARTQUEUE_MFA_TEST_BACKUP_KEY", raising=False)
    challenge = c.post(period + "/challenges", headers=owner, json={"purpose": "enroll"})
    assert challenge.status_code == 202
    proof = {"challenge_id": challenge.json()["challenge_id"], "code": identity_code}
    identity = c.post(period + "/identity", headers=owner, json=proof)
    assert identity.status_code == 200
    totp = pyotp.TOTP(identity.json()["setup_key"])
    enrolled = c.post(period + "/confirm", headers=owner, json=proof | {"code": totp.now()})
    assert enrolled.status_code == 200 and enrolled.json() == {"status": "enrolled"}

    # Freeze only the grant service's clock; the ordinary session never ages
    # out or needs to be edited to test the declared grant expiry boundary.
    current = datetime.now(UTC) + timedelta(seconds=30)

    class GrantClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return current.astimezone(tz) if tz is not None else current.replace(tzinfo=None)

    monkeypatch.setattr(privileged_step_up, "datetime", GrantClock)

    def issue():
        response = c.post(assign + "/step-up", headers=owner, json={"code": totp.at(current)})
        assert response.status_code == 200
        return response.json()

    def revision():
        response = c.get("/api/v1/staff/audit", headers=owner)
        assert response.status_code == 200
        return response.json()

    def assigned():
        response = c.get(BASE, headers=owner)
        assert response.status_code == 200
        return next(row["assigned_user_ids"] for row in response.json() if row["id"] == counter_id)

    old = issue()
    sessions = c.get("/api/v1/auth/sessions", headers=owner)
    assert sessions.status_code == 200
    before = revision()
    current = datetime.fromisoformat(old["expires_at"])
    denied = c.put(assign, headers=owner | {HEADER: old["grant"]}, json={"assigned": True})
    assert denied.status_code == 403 and denied.json()["code"] == "STAFF_STEP_UP_DENIED"
    assert assigned() == []
    assert revision() == before
    live = c.get("/api/v1/auth/sessions", headers=owner)
    assert live.status_code == 200 and live.json() == sessions.json()

    fresh = issue()
    granted = c.put(assign, headers=owner | {HEADER: fresh["grant"]}, json={"assigned": True})
    assert granted.status_code == 200 and assigned() == [member]
    audit = revision()
    assert sum(row["action"] == "counter_assigned" for row in audit) == 1
    assert sum(row["action"] == "privileged_step_up_used" for row in audit) == 1
