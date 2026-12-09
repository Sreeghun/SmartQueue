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
from sqlalchemy import insert, select
from sqlalchemy.orm import Session

from app import staff_api
from app.models import AccessSession, CounterAssignment
from app.privileged_mfa_adapter import SealedSeeds
from app.privileged_mfa_store import factors
from test_schedule_api import schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture


def test_fresh_staff_revocation_grant_only_removes_bound_member_once(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, service = setup(c)
    manager = _member(c, owner, "manager")
    _member(c, owner, "receptionist")

    def members():
        return c.get("/api/v1/staff/members", headers=owner).json()

    ids = {row["role"]: row["user_id"] for row in members()}
    owner_id, target, other = ids["owner"], ids["manager"], ids["receptionist"]
    counter = c.post("/api/v1/queue/counters", headers=owner, json={
        "name": "Synthetic staff counter", "service_id": service["service_id"],
    })
    assert counter.status_code == 201
    counter_id = counter.json()["id"]
    assert c.put(f"/api/v1/queue/counters/{counter_id}/assignments/{target}", headers=owner,
                 json={"assigned": True}).status_code == 200

    def assigned() -> bool:
        with Session(c.app.state.engine) as db:
            return db.scalar(select(CounterAssignment.counter_id).where(
                CounterAssignment.counter_id == UUID(counter_id), CounterAssignment.user_id == UUID(target),
            )) is not None

    root = "/api/v1/staff/members/"
    revoke = root + target + "/revoke"
    issue = root + target + "/revoke-step-up"
    assert c.post(issue, headers=owner, json={"code": "000000"}).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_TEST_REQUIRE_STAFF_REVOKE_STEP_UP", "true")
    assert c.post(revoke, headers=owner).status_code == 503
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST", "true")
    seed_key = bytes.fromhex(uuid4().hex + uuid4().hex)
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_KEY", seed_key.hex())
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_STAFF_GRANT_KEY", uuid4().hex + uuid4().hex)
    assert c.post(revoke, headers=owner).json()["code"] == "STAFF_STEP_UP_REQUIRED"
    assert c.post(revoke, headers=manager).status_code == 403
    assert {row["user_id"] for row in members()} == {owner_id, target, other}
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    assert c.post(revoke, headers=owner).status_code == 503
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")

    version = uuid4()
    synthetic_seed = b"00112233445566778899"
    vault = SealedSeeds("test1", {"test1": seed_key})
    second_session_token = secrets.token_urlsafe(32)
    session_digest = hmac.new(c.app.state.secret, f"session:{second_session_token}".encode(), hashlib.sha256).hexdigest()
    with Session(c.app.state.engine) as db, db.begin():
        db.add(AccessSession(id=uuid4(), user_id=UUID(owner_id), token_digest=session_digest,
                             expires_at=datetime.now(UTC)+timedelta(minutes=10)))
        db.execute(insert(factors).values(user_id=UUID(owner_id), version=version,
                                        sealed_payload=vault.seal(UUID(owner_id), version, synthetic_seed)))
    totp = pyotp.TOTP(base64.b32encode(synthetic_seed).decode("ascii"))
    # The previous complete counter stays valid across an ordinary request boundary.
    code = totp.at(datetime.now(UTC) - timedelta(seconds=30))
    assert c.post(issue, headers=manager, json={"code": code}).status_code == 403
    approval = c.post(issue, headers=owner, json={"code": code})
    assert approval.status_code == 200
    assert "no-store" in approval.headers["Cache-Control"]
    assert c.post(issue, headers=owner, json={"code": code}).status_code == 403
    signed = owner | {"X-Winterfell-Staff-Approval": approval.json()["grant"]}
    wrong_target = c.post(root + other + "/revoke", headers=signed)
    assert wrong_target.status_code == 403
    wrong_session = c.post(revoke, headers=signed | {"Authorization": "Bearer " + second_session_token})
    assert wrong_session.status_code == 403
    assert {row["user_id"] for row in members()} == {owner_id, target, other}

    audit_func = staff_api.audit

    def failed_audit(*args, **kwargs):
        if args[3] == "staff_revoked":
            raise RuntimeError("Synthetic audit failure")
        return audit_func(*args, **kwargs)

    with monkeypatch.context() as scoped:
        scoped.setattr(staff_api, "audit", failed_audit)
        with pytest.raises(RuntimeError, match="Synthetic audit failure"):
            c.post(revoke, headers=signed)
    assert assigned()
    assert {row["user_id"] for row in members()} == {owner_id, target, other}
    assert not any(row["action"] == "privileged_step_up_used"
                   for row in c.get("/api/v1/staff/audit", headers=owner).json())

    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(lambda _: c.post(revoke, headers=signed), range(2)))
    assert sorted(reply.status_code for reply in replies) == [200, 403]
    assert {row["user_id"] for row in members()} == {owner_id, other}
    assert not assigned()
    audit = c.get("/api/v1/staff/audit", headers=owner).json()
    assert sum(row["action"] == "privileged_step_up_used" for row in audit) == 1
    assert sum(row["action"] == "staff_revoked" and row["subject_id"] == target for row in audit) == 1
