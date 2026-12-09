"""Verify default-off professional intake against disposable PostgreSQL."""

from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import insert, select
from sqlalchemy.orm import Session

from app.business_verification import verification_reviewers
from app.main import access_session
from app.models import Professional, ProfessionalVerificationRequest, WorkspaceAudit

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
                            "specialty", "submitted_at"}
    with Session(c.app.state.engine) as db, db.begin():
        row = db.get(Professional, UUID(independent["professional_id"]))
        assert row is not None
        row.specialty = "Changed synthetic specialty"
    assert independent["professional_id"] not in {
        item["professional_id"] for item in c.get(path, headers=reviewer).json()
    }
    assert c.get(path, headers=owner).status_code == 403
