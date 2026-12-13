"""Verify default-off professional intake against disposable PostgreSQL."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from app.business_verification import verification_reviewers
from app.main import access_session
from app.models import Professional, ProfessionalVerificationDecision, ProfessionalVerificationRequest, WorkspaceAudit

from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture


def test_professional_test_intake_is_owner_scoped_and_idempotent(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    outsider, _ = setup(c)
    manager = _member(c, owner, "manager")
    public = login(c)
    prof = ids["professional_id"]
    tenant = UUID(owner["X-Tenant-ID"])
    path = f"/api/v1/professionals/{prof}/test-verification-request"
    assert c.post(path, headers=owner, json={"attested": True}).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION", "true")
    assert c.get(path, headers=public | {"X-Tenant-ID": str(tenant)}).status_code == 404
    assert c.get(path, headers=outsider).status_code == 404
    assert c.post(path, headers=outsider, json={"attested": True}).status_code == 404
    assert c.get(path, headers=manager).status_code == 403
    assert c.post(path, headers=manager, json={"attested": True}).status_code == 403
    for value in (1, "true", False):
        assert c.post(path, headers=owner, json={"attested": value}).status_code == 422
    assert c.post(path, headers=owner, json={"attested": True, "evidence": "synthetic"}).status_code == 422
    response = c.get(path, headers=owner)
    assert response.json() == {"status": "not_requested", "submitted_at": None}
    assert "no-store" in response.headers["Cache-Control"]

    def submit(_: int):
        return c.post(path, headers=owner, json={"attested": True})

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(submit, range(3)))
    first = results[0].json()
    assert all(r.status_code == 200 and r.json() == first for r in results)
    assert first["status"] == "requested" and first["submitted_at"]
    with Session(c.app.state.engine) as db, db.begin():
        row = db.get(Professional, UUID(prof))
        saved = db.get(ProfessionalVerificationRequest, (tenant, UUID(prof)))
        assert row is not None and saved is not None and row.name == saved.name
        audits = db.scalars(select(WorkspaceAudit).where(
            WorkspaceAudit.subject_id == UUID(prof),
            WorkspaceAudit.action == "test_professional_verification_requested",
        )).all()
        assert len(audits) == 1
        row.name = "Changed synthetic professional"
    assert c.get(path, headers=owner).json() == first | {"status": "details_changed"}
    assert submit(0).json() == first | {"status": "details_changed"}
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    assert c.get(path, headers=owner).status_code == 404



def test_professional_reviewer_queue_hides_affiliations_and_stale_snapshots(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    reviewer, own = setup(c)
    foreign, independent = setup(c)
    path = "/api/v1/platform/professional-verification/test-pending"
    assert c.get(path, headers=reviewer).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION", "true")
    assert c.get(path, headers=reviewer).status_code == 403
    for actor, ids in ((reviewer, own), (foreign, independent)):
        url = f"/api/v1/professionals/{ids['professional_id']}/test-verification-request"
        assert c.post(url, headers=actor, json={"attested": True}).status_code == 200
    with Session(c.app.state.engine) as db, db.begin():
        principal = access_session(db, c.app.state.secret, reviewer["Authorization"].removeprefix("Bearer "))
        assert principal is not None
        reviewer_id = principal.user_id
        db.execute(insert(verification_reviewers).values(user_id=reviewer_id))
    response = c.get(path, headers=reviewer)
    assert response.status_code == 200, response.text
    assert "no-store" in response.headers["Cache-Control"]
    rows = {item["professional_id"]:item for item in response.json()}
    assert own["professional_id"] not in rows
    receipt = rows[independent["professional_id"]]
    assert receipt["tenant_id"] == foreign["X-Tenant-ID"]
    assert set(receipt) == {"tenant_id", "professional_id", "business_name", "professional_name",
                            "specialty", "submitted_at", "registry_reference"}
    with Session(c.app.state.engine) as db, db.begin():
        row = db.get(Professional, UUID(independent["professional_id"]))
        assert row is not None
        row.specialty = "Changed synthetic specialty"
    assert independent["professional_id"] not in {
        item["professional_id"] for item in c.get(path, headers=reviewer).json()
    }
    assert c.get(path, headers=owner).status_code == 403


def test_professional_evidence_requires_current_attestation_and_is_immutable(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    other, _ = setup(c)
    manager = _member(c, owner, "manager")
    prof = ids["professional_id"]
    base = f"/api/v1/professionals/{prof}/test-verification-"
    evidence = base + "evidence"
    sample = {"registry_reference": "TEST-DEMO0001"}
    assert c.post(evidence, headers=owner, json=sample).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION", "true")
    assert c.post(evidence, headers=owner, json=sample).status_code == 404
    assert c.post(base + "request", headers=owner, json={"attested": True}).status_code == 200
    assert c.get(evidence, headers=owner).json() is None
    assert c.post(evidence, headers=manager, json=sample).status_code == 403
    assert c.get(evidence, headers=other).status_code == 404
    assert c.post(evidence, headers=other, json=sample).status_code == 404
    for invalid in ({"registry_reference": "license-123"}, sample | {"document": "invalid"}):
        assert c.post(evidence, headers=owner, json=invalid).status_code == 422

    def submit(_: int):
        return c.post(evidence, headers=owner, json=sample)

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(submit, range(3)))
    body = results[0].json()
    assert all(r.status_code == 200 and r.json() == body for r in results), results[0].text
    assert body["registry_reference"] == sample["registry_reference"] and body["submitted_at"]
    assert "no-store" in results[0].headers["Cache-Control"]
    assert c.get(evidence, headers=owner).json() == body
    assert c.post(evidence, headers=owner, json={"registry_reference": "TEST-DEMO0002"}).status_code == 409
    with Session(c.app.state.engine) as db, db.begin():
        audits = db.scalars(select(WorkspaceAudit).where(
            WorkspaceAudit.subject_id == UUID(prof),
            WorkspaceAudit.action == "test_professional_verification_evidence_recorded",
        )).all()
        assert len(audits) == 1
        row = db.get(Professional, UUID(prof))
        assert row is not None
        row.name = "Updated synthetic professional"
    assert c.get(evidence, headers=owner).status_code == 409
    assert submit(0).status_code == 409
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    assert c.get(evidence, headers=owner).status_code == 404


def test_professional_decision_is_bound_to_current_evidence_and_independent_grant(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    reviewer = login(c)
    manager = _member(c, owner, "manager")
    tenant = owner["X-Tenant-ID"]
    prof = ids["professional_id"]
    route = f"/api/v1/platform/professional-verification/{tenant}/{prof}/test-decision"
    queue = "/api/v1/platform/professional-verification/test-pending"
    base = f"/api/v1/professionals/{prof}/test-verification-"
    payload = {"decision": "approved", "reason": "details_confirmed", "registry_reference": "TEST-DEMO0001"}

    assert c.post(route, headers=reviewer, json=payload).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION", "true")
    assert c.post(route, headers=reviewer, json=payload).status_code == 403

    def grant(headers: dict[str, str]) -> UUID:
        with Session(c.app.state.engine) as db, db.begin():
            principal = access_session(db, c.app.state.secret, headers["Authorization"].removeprefix("Bearer "))
            assert principal is not None
            db.execute(insert(verification_reviewers).values(user_id=principal.user_id))
            return principal.user_id

    reviewer_id = grant(reviewer)
    grant(owner)
    grant(manager)
    assert c.post(base + "request", headers=owner, json={"attested": True}).status_code == 200
    assert c.post(route, headers=owner, json=payload).status_code == 404
    assert c.post(route, headers=manager, json=payload).status_code == 404
    assert c.get(base + "result", headers=owner).json() is None
    assert c.get(base + "result", headers=manager).status_code == 403
    assert c.post(route, headers=reviewer, json=payload).json()["code"] == "PROFESSIONAL_EVIDENCE_CHANGED"
    ref = payload["registry_reference"]
    assert c.post(base + "evidence", headers=owner, json={"registry_reference": ref}).status_code == 200
    assert any(row["professional_id"] == prof and row["registry_reference"] == ref
               for row in c.get(queue, headers=reviewer).json())
    assert c.post(route, headers=reviewer, json=payload | {"reason": "details_mismatch"}).status_code == 422
    assert c.post(route, headers=reviewer, json=payload | {"registry_reference": "TEST-DEMO0002"}).status_code == 409
    with Session(c.app.state.engine) as db, db.begin():
        row = db.get(Professional, UUID(prof))
        assert row is not None
        original = row.specialty
        row.specialty = "Temporary synthetic change"
    assert c.post(route, headers=reviewer, json=payload).json()["code"] == "PROFESSIONAL_DETAILS_CHANGED"
    with Session(c.app.state.engine) as db, db.begin():
        row = db.get(Professional, UUID(prof))
        assert row is not None
        row.specialty = original

    def decide(_: int):
        return c.post(route, headers=reviewer, json=payload)

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(decide, range(3)))
    body = results[0].json()
    assert all(result.status_code == 200 and result.json() == body for result in results), results[0].text
    assert set(body) == {"decision", "reason", "decided_at"}
    assert "no-store" in results[0].headers["Cache-Control"]
    assert c.get(base + "result", headers=owner).json() == body
    assert all(row["professional_id"] != prof for row in c.get(queue, headers=reviewer).json())
    alternate = {"decision": "rejected", "reason": "details_mismatch"}
    assert c.post(route, headers=reviewer, json=payload | alternate).json()["code"] == "ALREADY_DECIDED"
    with Session(c.app.state.engine) as db, db.begin():
        audits = db.scalars(select(WorkspaceAudit).where(
            WorkspaceAudit.subject_id == UUID(prof),
            WorkspaceAudit.action == "test_professional_verification_decided",
        )).all()
        assert len(audits) == 1
        db.execute(delete(verification_reviewers).where(verification_reviewers.c.user_id == reviewer_id))
    assert decide(0).status_code == 403
    # Revoking a reviewer's grant blocks further decisions but is not a
    # reason to silently rewrite the owner's already-issued test receipt.
    assert c.get(base + "result", headers=owner).json() == body
    with Session(c.app.state.engine) as db, db.begin():
        row = db.get(Professional, UUID(prof))
        assert row is not None
        row.specialty = "Changed specialty after approval"
    assert c.get(base + "request", headers=owner).json()["status"] == "details_changed"
    for surface in ("evidence", "result"):
        stale = c.get(base + surface, headers=owner)
        assert stale.status_code == 409
        assert stale.json()["code"] == "PROFESSIONAL_DETAILS_CHANGED"
        assert "decision" not in stale.json() and ref not in stale.text
    with Session(c.app.state.engine) as db, db.begin():
        row = db.get(Professional, UUID(prof))
        assert row is not None
        row.active = False
        historical = db.get(ProfessionalVerificationDecision, (UUID(tenant), UUID(prof)))
        assert historical is not None and historical.decision == "approved"
    for surface in ("request", "evidence", "result"):
        assert c.get(base + surface, headers=owner).status_code == 404

    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    assert c.get(base + "result", headers=owner).status_code == 404


def test_rejected_professional_receipt_is_final_without_disturbing_other_pending_review(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    neighbor, neighbor_ids = setup(c)
    first_reviewer, second_reviewer = login(c), login(c)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION", "true")

    with Session(c.app.state.engine) as db, db.begin():
        for reviewer in (first_reviewer, second_reviewer):
            principal = access_session(db, c.app.state.secret, reviewer["Authorization"].removeprefix("Bearer "))
            assert principal is not None
            db.execute(insert(verification_reviewers).values(user_id=principal.user_id))

    prof, other_prof = ids["professional_id"], neighbor_ids["professional_id"]
    base = f"/api/v1/professionals/{prof}/test-verification-"
    other_base = f"/api/v1/professionals/{other_prof}/test-verification-"
    ref = "TEST-REVIEW01"
    for path, actor, reference in ((base, owner, ref), (other_base, neighbor, "TEST-REVIEW02")):
        assert c.post(path + "request", headers=actor, json={"attested": True}).status_code == 200
        assert c.post(path + "evidence", headers=actor, json={"registry_reference": reference}).status_code == 200
        assert c.get(path + "result", headers=actor).json() is None

    pending = "/api/v1/platform/professional-verification/test-pending"
    rows_before = c.get(pending, headers=first_reviewer)
    assert rows_before.status_code == 200
    assert {prof, other_prof} <= {row["professional_id"] for row in rows_before.json()}
    tenant = owner["X-Tenant-ID"]
    route = f"/api/v1/platform/professional-verification/{tenant}/{prof}/test-decision"
    rejection = {"decision": "rejected", "reason": "insufficient_evidence", "registry_reference": ref}
    decided = c.post(route, headers=first_reviewer, json=rejection)
    assert decided.status_code == 200, decided.text
    receipt = decided.json()
    assert set(receipt) == {"decision", "reason", "decided_at"}
    assert receipt["decision"] == "rejected" and receipt["reason"] == "insufficient_evidence"
    read = c.get(base + "result", headers=owner)
    assert read.status_code == 200 and read.json() == receipt
    assert "no-store" in read.headers["Cache-Control"]
    assert c.post(route, headers=first_reviewer, json=rejection).json() == receipt

    # A separately granted reviewer arriving later sees no open decision to take.
    approval = rejection | {"decision": "approved", "reason": "details_confirmed"}
    later = c.post(route, headers=second_reviewer, json=approval)
    assert later.status_code == 409 and later.json()["code"] == "ALREADY_DECIDED"
    rows = c.get(pending, headers=second_reviewer)
    assert rows.status_code == 200
    assert rows.json() == [row for row in rows_before.json() if row["professional_id"] != prof]
    assert c.get(other_base + "result", headers=neighbor).json() is None
    assert c.get(base + "result", headers=owner).json() == receipt

    with Session(c.app.state.engine) as db:
        profile = db.get(Professional, UUID(prof))
        assert profile is not None and profile.active
        audit_rows = db.scalars(select(WorkspaceAudit).where(
            WorkspaceAudit.subject_id == UUID(prof),
            WorkspaceAudit.action == "test_professional_verification_decided",
        )).all()
        assert len(audit_rows) == 1


def test_independent_concurrent_reviewers_publish_only_one_private_decision(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    neighbor, neighbor_ids = setup(c)
    reviewers = (login(c), login(c))
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION", "true")
    reviewer_ids = []
    with Session(c.app.state.engine) as db, db.begin():
        for reviewer in reviewers:
            principal = access_session(db, c.app.state.secret, reviewer["Authorization"].removeprefix("Bearer "))
            assert principal is not None
            reviewer_ids.append(principal.user_id)
            db.execute(insert(verification_reviewers).values(user_id=principal.user_id))

    def prepare(actor: dict[str, str], professional: str, reference: str) -> str:
        base = f"/api/v1/professionals/{professional}/test-verification-"
        assert c.post(base + "request", headers=actor, json={"attested": True}).status_code == 200
        assert c.post(base + "evidence", headers=actor, json={"registry_reference": reference}).status_code == 200
        return base + "result"

    prof = ids["professional_id"]
    tenant = owner["X-Tenant-ID"]
    result_url = prepare(owner, prof, "TEST-RACE0001")
    neighbor_url = prepare(neighbor, neighbor_ids["professional_id"], "TEST-RACE0002")
    pending = "/api/v1/platform/professional-verification/test-pending"
    original_queue = c.get(pending, headers=reviewers[0]).json()
    assert {prof, neighbor_ids["professional_id"]} <= {row["professional_id"] for row in original_queue}

    route = f"/api/v1/platform/professional-verification/{tenant}/{prof}/test-decision"
    decisions = (("approved", "details_confirmed"), ("rejected", "details_mismatch"))
    ready = Barrier(2)

    def apply(index: int):
        decision, reason = decisions[index]
        ready.wait(timeout=10)
        return c.post(route, headers=reviewers[index], json={
            "decision": decision, "reason": reason, "registry_reference": "TEST-RACE0001",
        })

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(apply, range(2)))
    assert sorted(response.status_code for response in results) == [200, 409]
    winner = 0 if results[0].status_code == 200 else 1
    assert results[1 - winner].json()["code"] == "ALREADY_DECIDED"
    receipt = results[winner].json()
    assert set(receipt) == {"decision", "reason", "decided_at"}
    assert (receipt["decision"], receipt["reason"]) == decisions[winner]
    read = c.get(result_url, headers=owner)
    assert read.status_code == 200 and read.json() == receipt
    assert "no-store" in read.headers["Cache-Control"]
    assert c.get(neighbor_url, headers=neighbor).json() is None
    assert c.get(pending, headers=reviewers[1 - winner]).json() == [
        row for row in original_queue if row["professional_id"] != prof
    ]
    with Session(c.app.state.engine) as db:
        profile = db.get(Professional, UUID(prof))
        assert profile is not None and profile.active
        saved = db.get(ProfessionalVerificationDecision, (UUID(tenant), UUID(prof)))
        assert saved is not None and saved.reviewed_by == reviewer_ids[winner]
        audits = db.scalars(select(WorkspaceAudit).where(
            WorkspaceAudit.subject_id == UUID(prof),
            WorkspaceAudit.action == "test_professional_verification_decided",
        )).all()
        assert len(audits) == 1 and audits[0].actor_id == reviewer_ids[winner]
        assert audits[0].detail == {"decision": receipt["decision"], "reason": receipt["reason"]}


def test_accepting_staff_invitation_removes_one_professional_from_review_queue(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION", "true")
    owner, target = setup(c)
    neighbor, adjacent = setup(c)
    independent = login(c)
    identity = {"channel": "email", "identifier": f"reviewer-{uuid4().hex}@example.com"}
    challenge = c.post("/api/v1/auth/register", json=identity)
    assert challenge.status_code == 202
    session = c.post("/api/v1/auth/verify-otp", json={
        "challenge_id": challenge.json()["challenge_id"], "code": "640625",
    })
    assert session.status_code == 200
    reviewer = {"Authorization": "Bearer " + session.json()["access_token"]}

    with Session(c.app.state.engine) as db, db.begin():
        for actor in (reviewer, independent):
            principal = access_session(db, c.app.state.secret, actor["Authorization"].removeprefix("Bearer "))
            assert principal is not None
            db.execute(insert(verification_reviewers).values(user_id=principal.user_id))

    prof, neighboring_prof = target["professional_id"], adjacent["professional_id"]
    ref = "TEST-AFFIELD1"
    for actor, subject, reference in ((owner, prof, ref), (neighbor, neighboring_prof, "TEST-AFFIELD2")):
        base = f"/api/v1/professionals/{subject}/test-verification-"
        assert c.post(base + "request", headers=actor, json={"attested": True}).status_code == 200
        assert c.post(base + "evidence", headers=actor, json={"registry_reference": reference}).status_code == 200

    queue = "/api/v1/platform/professional-verification/test-pending"

    def read_queue(actor: dict[str, str]) -> dict[str, dict[str, str]]:
        response = c.get(queue, headers=actor)
        assert response.status_code == 200
        assert "no-store" in response.headers["Cache-Control"]
        return {row["professional_id"]: row for row in response.json()}

    before = read_queue(reviewer)
    assert prof in before and neighboring_prof in before
    invitation = c.post("/api/v1/staff/invitations", headers=owner, json=identity | {"role": "manager"})
    assert invitation.status_code == 201
    assert read_queue(reviewer) == before  # A pending invitation is not staff membership.

    accepted = c.post(f"/api/v1/account/invitations/{invitation.json()['id']}/accept", headers=reviewer)
    assert accepted.status_code == 200, accepted.text
    assert read_queue(reviewer) == {key: row for key, row in before.items() if key != prof}
    assert read_queue(independent) == before
    owner_result = f"/api/v1/professionals/{prof}/test-verification-result"
    assert c.get(owner_result, headers=owner).json() is None  # No implicit decision from a role change.

    receipt = c.post(
        f"/api/v1/platform/professional-verification/{owner['X-Tenant-ID']}/{prof}/test-decision",
        headers=independent, json={
            "decision": "approved", "reason": "details_confirmed", "registry_reference": ref,
        },
    )
    assert receipt.status_code == 200, receipt.text
    assert c.get(owner_result, headers=owner).json() == receipt.json()
    assert read_queue(reviewer)[neighboring_prof] == before[neighboring_prof]
    assert c.get(
        f"/api/v1/professionals/{neighboring_prof}/test-verification-result", headers=neighbor,
    ).json() is None


def test_pending_review_survives_reviewer_handoff_and_decides_once(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    original, replacement = login(c), login(c)
    tenant = owner["X-Tenant-ID"]
    professional = ids["professional_id"]
    queue = "/api/v1/platform/professional-verification/test-pending"
    owner_path = f"/api/v1/professionals/{professional}/test-verification-"
    decision_path = f"/api/v1/platform/professional-verification/{tenant}/{professional}/test-decision"
    evidence = {"registry_reference": "TEST-DEMO0101"}
    decision = evidence | {"decision": "approved", "reason": "details_confirmed"}
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION", "true")

    def principal_id(headers):
        with Session(c.app.state.engine) as db:
            principal = access_session(db, c.app.state.secret, headers["Authorization"].removeprefix("Bearer "))
            assert principal is not None
            return principal.user_id

    original_id, replacement_id = principal_id(original), principal_id(replacement)
    with Session(c.app.state.engine) as db, db.begin():
        db.execute(insert(verification_reviewers).values(user_id=original_id))
    assert c.post(owner_path + "request", headers=owner, json={"attested": True}).status_code == 200
    assert c.post(owner_path + "evidence", headers=owner, json=evidence).status_code == 200
    first_queue = c.get(queue, headers=original)
    assert first_queue.status_code == 200
    saved_row = next(row for row in first_queue.json() if row["professional_id"] == professional)
    assert saved_row["registry_reference"] == evidence["registry_reference"]

    # The disposable platform fixture hands independent reviewer authority
    # over. Normal account sessions and verified owner evidence remain intact.
    with Session(c.app.state.engine) as db, db.begin():
        db.execute(delete(verification_reviewers).where(verification_reviewers.c.user_id == original_id))
        db.execute(insert(verification_reviewers).values(user_id=replacement_id))
    assert c.get("/api/v1/auth/sessions", headers=original).status_code == 200
    assert c.get(queue, headers=original).status_code == 403
    denied = c.post(decision_path, headers=original, json=decision)
    assert denied.status_code == 403
    assert evidence["registry_reference"] not in denied.text
    state = c.get(owner_path + "result", headers=owner)
    assert state.status_code == 200 and state.json() is None

    fresh_queue = c.get(queue, headers=replacement)
    assert fresh_queue.status_code == 200
    assert saved_row in fresh_queue.json()
    final = c.post(decision_path, headers=replacement, json=decision)
    assert final.status_code == 200 and final.json()["decision"] == "approved"
    assert c.get(owner_path + "result", headers=owner).json() == final.json()
    assert c.get(queue, headers=replacement).json() == [
        row for row in fresh_queue.json() if row["professional_id"] != professional
    ]
    with Session(c.app.state.engine) as db:
        persisted = db.get(ProfessionalVerificationDecision, (UUID(tenant), UUID(professional)))
        assert persisted is not None and persisted.reviewed_by == replacement_id
        audit = db.scalars(select(WorkspaceAudit).where(
            WorkspaceAudit.subject_id == UUID(professional),
            WorkspaceAudit.action == "test_professional_verification_decided",
        )).all()
        assert len(audit) == 1 and audit[0].actor_id == replacement_id
