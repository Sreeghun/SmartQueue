"""Test approval is bound to the submitted business snapshot, not later edits."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from app.business_verification import verification_reviewers
from app.main import app
from app.models import Tenant
from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_changed_attestation_cannot_receive_test_approval(
    schedule_client: TestClient, monkeypatch,
) -> None:
    client = schedule_client
    owner, _ = setup(client)
    tenant = UUID(owner["X-Tenant-ID"])
    request_path = "/api/v1/business-verification/request"
    evidence_path = "/api/v1/business-verification/test-evidence"
    result_path = "/api/v1/business-verification/test-result"
    decision_path = f"/api/v1/platform/business-verification/requests/{tenant}/decision"
    for value in (1, "true", False):
        assert client.post(request_path, headers=owner, json={"attested": value}).status_code == 422
    assert client.post(request_path, headers=owner, json={"attested": True}).status_code == 200
    reviewer = login(client)
    # Read the reviewer identity from the authenticated session, never from an
    # untrusted request body. Grant only in the disposable test database.
    from app.main import access_session
    from sqlalchemy.orm import Session

    with Session(app.state.engine) as db:
        session = access_session(db, app.state.secret, reviewer["Authorization"].split(" ", 1)[1])
        assert session is not None
        db.execute(sa.insert(verification_reviewers).values(user_id=session.user_id))
        db.commit()
    monkeypatch.setenv("SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST", "true")
    evidence = client.post(evidence_path, headers=owner, json={"registry_reference": "TEST-ABC12345"})
    assert evidence.status_code == 200, evidence.text
    with app.state.engine.begin() as conn:
        conn.execute(sa.update(Tenant).where(Tenant.id == tenant).values(name="Changed synthetic salon"))
    approved = {"decision": "approved", "reason": "details_confirmed"}
    result = client.post(decision_path, headers=reviewer, json=approved)
    assert result.status_code == 409 and result.json()["code"] == "VERIFICATION_DETAILS_CHANGED"
    assert client.get(result_path, headers=owner).json() == {"result": None}
    with app.state.engine.begin() as conn:
        conn.execute(sa.update(Tenant).where(Tenant.id == tenant).values(name="Synthetic salon"))
    result = client.post(decision_path, headers=reviewer, json=approved)
    assert result.status_code == 200, result.text
    assert client.post(decision_path, headers=reviewer, json=approved).json() == result.json()


def test_independent_approval_serializes_with_first_owner_evidence(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from sqlalchemy.orm import Session

    from app.main import access_session

    client = schedule_client
    owner, _ = setup(client)
    neighbor, _ = setup(client)
    tenant = owner["X-Tenant-ID"]
    request_path = "/api/v1/business-verification/request"
    result_path = "/api/v1/business-verification/test-result"
    evidence_path = "/api/v1/business-verification/test-evidence"
    platform = f"/api/v1/platform/business-verification/requests/{tenant}"
    reference = {"registry_reference": "TEST-RACE0001"}
    approved = {"decision": "approved", "reason": "details_confirmed"}
    monkeypatch.setenv("SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST", "true")
    for actor in (owner, neighbor):
        assert client.post(request_path, headers=actor, json={"attested": True}).status_code == 200
    reviewer = login(client)
    with Session(app.state.engine) as db, db.begin():
        session = access_session(db, app.state.secret, reviewer["Authorization"].split(" ", 1)[1])
        assert session is not None
        db.execute(sa.insert(verification_reviewers).values(user_id=session.user_id))

    assert client.get(platform + "/evidence", headers=reviewer).json() == {"evidence": None}
    gate = Barrier(2)

    def submit():
        gate.wait(timeout=10)
        return client.post(evidence_path, headers=owner, json=reference)

    def decide():
        gate.wait(timeout=10)
        return client.post(platform + "/decision", headers=reviewer, json=approved)

    with ThreadPoolExecutor(max_workers=2) as pool:
        evidence_future = pool.submit(submit)
        decision_future = pool.submit(decide)
        evidence = evidence_future.result(timeout=15)
        decision = decision_future.result(timeout=15)

    assert evidence.status_code == 200, evidence.text
    assert evidence.json()["registry_reference"] == reference["registry_reference"]
    assert client.get(evidence_path, headers=owner).json() == {"evidence": evidence.json()}
    if decision.status_code == 409:
        assert decision.json()["code"] == "EVIDENCE_REQUIRED"
        assert client.get(result_path, headers=owner).json() == {"result": None}
        # Reading newly committed evidence must not implicitly approve the request.
        assert client.get(platform + "/evidence", headers=reviewer).json() == {"evidence": evidence.json()}
        assert client.get(result_path, headers=owner).json() == {"result": None}
        decision = client.post(platform + "/decision", headers=reviewer, json=approved)

    assert decision.status_code == 200, decision.text
    assert client.get(result_path, headers=owner).json() == {"result": decision.json()}
    assert client.post(platform + "/decision", headers=reviewer, json=approved).json() == decision.json()
    assert client.get(platform + "/evidence", headers=reviewer).status_code == 404
    assert client.get(result_path, headers=neighbor).json() == {"result": None}
    assert client.get(evidence_path, headers=neighbor).json() == {"evidence": None}
