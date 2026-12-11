"""Real PostgreSQL/API review checks with synthetic raster adapters and fixture photos."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.main import access_session
from app.media_processing import PNG_SIGNATURE, ScanVerdict
from app.media_worker import MediaWorker
from app.models import BusinessMediaProcessing, BusinessMediaReview, Membership, WorkspaceAudit

from test_media_worker import FixtureDecoder, FixtureScanner, received, stores as fixture_stores
from test_schedule_api import schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
stores = fixture_stores


@pytest.fixture
def review_stores(stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch) -> tuple[Path, Path]:
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_REVIEW", "true")
    monkeypatch.setenv("SMARTQUEUE_MEDIA_PRIVATE_OUTPUT_DIR", str(stores[1]))
    return stores


def _worker(c: TestClient, owner: dict[str, str], paths: tuple[Path, Path],
            verdict: ScanVerdict = ScanVerdict.CLEAN) -> MediaWorker:
    return MediaWorker(c.app.state.engine, *paths, tenant_id=UUID(owner["X-Tenant-ID"]),
                       scanner=FixtureScanner(verdict), decoder=FixtureDecoder())


def _path(media_id: UUID) -> str:
    return f"/api/v1/business-media/{media_id}"


def _approval(token: str) -> dict[str, str | int]:
    return {"decision": "approve", "expected_revision": 0, "preview_token": token}


def test_staff_preview_then_approve_and_revoke_with_audit(
    schedule_client: TestClient, review_stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    outside, _ = setup(c)
    manager = _member(c, owner, "manager")
    receptionist = _member(c, owner, "receptionist")
    mid = received(c, owner)
    path = _path(mid)
    assert c.get(f"{path}/review", headers=owner).json()["processing"] == "queued"
    assert c.get(f"{path}/preview", headers=owner).status_code == 409
    assert _worker(c, owner, review_stores).drain()["ready"] == 1
    assert c.get(f"{path}/preview").status_code == 401
    assert c.get(f"{path}/preview", headers=outside).status_code == 404
    assert c.get(f"{path}/preview", headers=receptionist).status_code == 403
    assert c.post(f"{path}/review", headers=owner,
                  json={"decision": "approve", "expected_revision": 0}).status_code == 409
    response = c.get(f"{path}/preview", headers=manager)
    assert response.status_code == 200, response.text
    assert response.content.startswith(PNG_SIGNATURE)
    assert response.headers["content-type"] == "image/png"
    assert "no-store" in response.headers["cache-control"]
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["cross-origin-resource-policy"] == "same-origin"
    td = _approval(response.headers["x-media-preview-token"])
    assert c.post(f"{path}/review", headers=owner, json=td).status_code == 409
    decision = c.post(f"{path}/review", headers=manager, json=td)
    assert decision.status_code == 200, decision.text
    assert decision.json()["review"] == "approved"
    assert set(decision.json()) == {"id", "processing", "review", "revision", "reviewed_at"}
    assert c.get(f"{path}/preview").status_code == 401
    assert c.get(f"{path}/bytes", headers=owner).status_code == 404
    with Session(c.app.state.engine) as db:
        artifact = db.get(BusinessMediaProcessing, mid)
        assert artifact is not None
        assert artifact.artifact_sha256 == sha256(response.content).hexdigest()
        # Revocation must still succeed after storage failure.
        (review_stores[1] / artifact.artifact_object_id).unlink()
    revoked = c.post(f"{path}/review", headers=owner, json={"decision": "revoke", "expected_revision": 1})
    assert revoked.status_code == 200, revoked.text
    assert revoked.json()["review"] == "revoked"
    assert c.get(f"{path}/preview", headers=owner).status_code == 404
    assert c.post(f"{path}/review", headers=manager, json=td).status_code == 409
    with Session(c.app.state.engine) as db:
        entries = db.scalars(select(BusinessMediaReview).where(
            BusinessMediaReview.media_id == mid,
        ).order_by(BusinessMediaReview.revision)).all()
        assert [e.decision for e in entries] == ["approve", "revoke"]
        assert entries[0].reviewed_by != entries[1].reviewed_by
        audits = db.scalars(select(WorkspaceAudit.action).where(WorkspaceAudit.subject_id == mid)).all()
        assert set(audits) == {
            "business_media_quarantined", "business_media_review_approve", "business_media_review_revoke",
        }


def test_tamper_and_concurrent_review_are_fail_closed(
    schedule_client: TestClient, review_stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    mid = received(c, owner)
    assert _worker(c, owner, review_stores).drain()["ready"] == 1
    path = _path(mid)
    p = c.get(f"{path}/preview", headers=owner)
    approval = _approval(p.headers["x-media-preview-token"])
    artifact = next(review_stores[1].iterdir())
    original = artifact.read_bytes()
    artifact.write_bytes(original[:-1] + bytes([original[-1] ^ 1]))
    assert c.get(f"{path}/preview", headers=owner).status_code == 503
    assert c.post(f"{path}/review", headers=owner, json=approval).status_code == 503
    artifact.write_bytes(original)

    def decide(_: int) -> int:
        return c.post(f"{path}/review", headers=owner, json=approval).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sorted(executor.map(decide, range(2))) == [200, 409]


def test_disabled_switch_scanner_rejection_and_review_rejection(
    schedule_client: TestClient, review_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    media_id = received(c, owner)
    path = _path(media_id)
    monkeypatch.delenv("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_REVIEW")
    assert c.get(f"{path}/review", headers=owner).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_REVIEW", "true")
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    assert c.get(f"{path}/preview", headers=owner).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    assert _worker(c, owner, review_stores, ScanVerdict.INFECTED).drain()["rejected"] == 1
    assert c.get(f"{path}/review", headers=owner).json()["processing"] == "rejected"
    assert c.get(f"{path}/preview", headers=owner).status_code == 409

    clean_path = _path(received(c, owner))
    assert _worker(c, owner, review_stores).drain()["ready"] == 1
    response = c.post(f"{clean_path}/review", headers=owner, json={"decision": "reject", "expected_revision": 0})
    assert response.status_code == 200, response.text
    assert response.json()["review"] == "rejected"
    assert c.get(f"{clean_path}/preview", headers=owner).status_code == 404


def test_previous_preview_does_not_extend_manager_permission(
    schedule_client: TestClient, review_stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    manager = _member(c, owner, "manager")
    mid = received(c, owner)
    assert _worker(c, owner, review_stores).drain()["ready"] == 1
    path = _path(mid)
    preview = c.get(f"{path}/preview", headers=manager)
    assert preview.status_code == 200, preview.text
    stored_approval = _approval(preview.headers["x-media-preview-token"])
    with Session(c.app.state.engine) as db, db.begin():
        session = access_session(db, c.app.state.secret, manager["Authorization"].removeprefix("Bearer "))
        assert session is not None
        membership = db.scalar(select(Membership).where(
            Membership.tenant_id == UUID(owner["X-Tenant-ID"]), Membership.user_id == session.user_id,
        ))
        assert membership is not None and membership.role == "manager"
        membership.role = "receptionist"

    # The account session still works, but cannot authorize private review.
    assert c.get("/api/v1/auth/sessions", headers=manager).status_code == 200
    denied_preview = c.get(f"{path}/preview", headers=manager)
    assert denied_preview.status_code == 403 and "x-media-preview-token" not in denied_preview.headers
    assert c.post(f"{path}/review", headers=manager, json=stored_approval).status_code == 403
    with Session(c.app.state.engine) as db:
        assert db.scalar(select(BusinessMediaReview).where(BusinessMediaReview.media_id == mid)) is None

    owner_preview = c.get(f"{path}/preview", headers=owner)
    assert owner_preview.status_code == 200 and owner_preview.content == preview.content
    approved = c.post(f"{path}/review", headers=owner, json=_approval(owner_preview.headers["x-media-preview-token"]))
    assert approved.status_code == 200 and approved.json()["review"] == "approved"


def test_scanner_recovery_requires_fresh_upload_and_explicit_review(
    schedule_client: TestClient, review_stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    failed = received(c, owner)
    failed_path = _path(failed)
    assert _worker(c, owner, review_stores, ScanVerdict.UNKNOWN).drain() == {"failed": 1}
    assert c.get(f"{failed_path}/review", headers=owner).json()["processing"] == "failed"
    assert c.get(f"{failed_path}/preview", headers=owner).status_code == 409
    assert not list(review_stores[1].iterdir())

    restored = _worker(c, owner, review_stores)
    assert not restored.drain()
    replacement = received(c, owner)
    assert replacement != failed
    replacement_path = _path(replacement)
    assert restored.drain() == {"ready": 1}
    preview = c.get(f"{replacement_path}/preview", headers=owner)
    assert preview.status_code == 200
    approval = _approval(preview.headers["x-media-preview-token"])
    assert c.get(f"{replacement_path}/review", headers=owner).json()["review"] == "pending"
    decision = c.post(f"{replacement_path}/review", headers=owner, json=approval)
    assert decision.status_code == 200
    assert decision.json()["review"] == "approved"
    assert c.get(f"{failed_path}/review", headers=owner).json()["processing"] == "failed"
    assert c.get(f"{failed_path}/preview", headers=owner).status_code == 409
    for path in (failed_path, replacement_path):
        assert c.get(f"{path}/bytes", headers=owner).status_code == 404
