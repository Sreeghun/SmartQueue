"""A counter assignment approval cannot assign a staff member after revocation."""
import base64
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pyotp
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import insert
from sqlalchemy.orm import Session

from app.counter_assignment_step_up import FLAG
from app.models import Membership
from app.privileged_mfa_adapter import SealedSeeds
from app.privileged_mfa_store import factors

from test_schedule_api import schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
COUNTERS = "/api/v1/queue/counters"
MEMBERS = "/api/v1/staff/members"
APPROVAL = "X-Winterfell-Staff-Approval"


def test_revoked_roster_member_cannot_be_assigned_with_old_approval(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    client = schedule_client
    owner, ids = setup(client)
    neighbor, neighbor_ids = setup(client)
    _member(client, owner, "receptionist")
    _member(client, owner, "manager")
    _member(client, neighbor, "receptionist")

    def roster(headers: dict[str, str]) -> dict[str, str]:
        result = client.get(MEMBERS, headers=headers)
        assert result.status_code == 200, result.text
        return {row["role"]: row["user_id"] for row in result.json()}

    roles = roster(owner)
    revoked, replacement = roles["receptionist"], roles["manager"]
    neighbor_user = roster(neighbor)["receptionist"]

    def create_counter(headers: dict[str, str], service: str, name: str) -> str:
        result = client.post(COUNTERS, headers=headers, json={"service_id": service, "name": name})
        assert result.status_code == 201, result.text
        return result.json()["id"]

    counter_id = create_counter(owner, ids["service_id"], "Local fixture counter")
    neighbor_counter = create_counter(neighbor, neighbor_ids["service_id"], "Neighbor fixture counter")
    assert client.put(f"{COUNTERS}/{neighbor_counter}/assignments/{neighbor_user}", headers=neighbor,
                      json={"assigned": True}).status_code == 200

    def counters(headers: dict[str, str]) -> list[dict]:
        result = client.get(COUNTERS, headers=headers)
        assert result.status_code == 200, result.text
        return result.json()

    original_neighbor = counters(neighbor)
    monkeypatch.setenv(FLAG, "true")
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST", "true")
    seed_key = secrets.token_bytes(32)
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_KEY", seed_key.hex())
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_STAFF_GRANT_KEY", secrets.token_hex(32))
    owner_id = UUID(roles["owner"])
    seed, version = secrets.token_bytes(20), uuid4()
    vault = SealedSeeds("test1", {"test1": seed_key})
    with Session(client.app.state.engine) as db, db.begin():
        db.execute(insert(factors).values(user_id=owner_id, version=version,
                                          sealed_payload=vault.seal(owner_id, version, seed)))
    otp = pyotp.TOTP(base64.b32encode(seed).decode("ascii"))
    now = datetime.now(UTC)

    class FixedGrantClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return now.astimezone(tz) if tz is not None else now.replace(tzinfo=None)

    monkeypatch.setattr("app.privileged_step_up.datetime", FixedGrantClock)

    action = f"{COUNTERS}/{counter_id}/assignments/{revoked}"
    add = {"assigned": True}
    no_approval = client.put(action, headers=owner, json=add)
    assert no_approval.status_code == 403
    assert no_approval.json()["code"] == "STAFF_STEP_UP_REQUIRED"

    prior = client.post(action + "/step-up", headers=owner,
                        json={"code": otp.at(now - timedelta(seconds=30))})
    assert prior.status_code == 200, prior.text
    assert "no-store" in prior.headers["Cache-Control"]
    revoke = client.post(f"{MEMBERS}/{revoked}/revoke", headers=owner)
    assert revoke.status_code == 200, revoke.text
    members = client.get(MEMBERS, headers=owner).json()
    assert all(row["user_id"] != revoked for row in members)
    with Session(client.app.state.engine) as db:
        member = db.get(Membership, (UUID(owner["X-Tenant-ID"]), UUID(revoked)))
        assert member is not None and member.status == "inactive"

    old_approval = owner | {APPROVAL: prior.json()["grant"]}
    blocked = client.put(action, headers=old_approval, json=add)
    assert blocked.status_code == 404, blocked.text
    assert blocked.json()["code"] == "RESOURCE_NOT_FOUND"
    assert counters(owner)[0]["assigned_user_ids"] == []
    assert counters(neighbor) == original_neighbor

    current_code = otp.at(now)
    assert client.post(action + "/step-up", headers=owner, json={"code": current_code}).status_code == 404
    eligible_action = f"{COUNTERS}/{counter_id}/assignments/{replacement}"
    approved = client.post(eligible_action + "/step-up", headers=owner, json={"code": current_code})
    assert approved.status_code == 200, approved.text
    result = client.put(eligible_action, headers=owner | {APPROVAL: approved.json()["grant"]}, json=add)
    assert result.status_code == 200, result.text
    assert counters(owner)[0]["assigned_user_ids"] == [replacement]
    assert counters(neighbor) == original_neighbor
    audit = client.get("/api/v1/staff/audit", headers=owner)
    assert audit.status_code == 200, audit.text
    assert sum(row["action"] == "counter_assigned" for row in audit.json()) == 1
    assert sum(row["action"] == "privileged_step_up_used" for row in audit.json()) == 1
