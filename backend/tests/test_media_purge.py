"""The local-only purge deletes verified synthetic bytes, not records."""
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import media_intake_api, media_purge_api
from app.media_processing import Raster, _encode_png
from app.models import BusinessMedia, BusinessMediaProcessing, BusinessTestMediaPurge, Tenant, WorkspaceAudit

from test_media_cover import _approved
from test_media_gallery import _OWNER, _gallery, _payload, _upload
from test_media_review import _path, _worker
from test_media_review import review_stores as private_review_stores
from test_media_review import stores as review_dirs_fixture
from test_schedule_api import schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
review_stores = private_review_stores
stores = review_dirs_fixture
pytestmark = pytest.mark.skipif(os.name != "posix", reason="Requires anchored POSIX storage.")


@pytest.fixture
def purge_stores(review_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch) -> tuple[Path, Path]:
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_PURGE", "true")
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_WITHDRAWAL", "true")
    return review_stores


def _seed(c: TestClient, paths: tuple[Path, Path]) -> tuple[dict[str, str], UUID, Path, Path]:
    owner, _ = setup(c)
    mid = _upload(c, owner)
    assert _worker(c, owner, paths).drain()["ready"] == 1
    _approved(c, owner, mid)
    with Session(c.app.state.engine) as db:
        row = db.get(BusinessMedia, mid)
        derivative = db.get(BusinessMediaProcessing, mid)
        assert row and derivative
        return owner, mid, paths[0] / row.object_id, paths[1] / derivative.artifact_object_id


def _withdraw(c: TestClient, owner: dict[str, str], mid: UUID) -> None:
    response = c.post(_path(mid) + "/withdraw", headers=owner, json={"confirmed": True})
    assert response.status_code == 200, response.text


def test_purge_is_owner_confirmed_and_repeatable_with_one_audit_receipt(
    schedule_client: TestClient, purge_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, mid, source, derivative = _seed(c, purge_stores)
    manager = _member(c, owner, "manager")
    other, _ = setup(c)
    endpoint = _path(mid) + "/test-purge"
    assert c.post(endpoint, headers=owner, json={"confirmed": True}).status_code == 409
    assert c.get(endpoint, headers=owner).status_code == 409
    _withdraw(c, owner, mid)
    assert c.get(endpoint, headers=owner).json() == {"status": "ready", "completed_at": None}
    for headers, status in (({}, 401), (manager, 403), (other, 404)):
        assert c.post(endpoint, headers=headers, json={"confirmed": True}).status_code == status
        assert c.get(endpoint, headers=headers).status_code == status
    for value in (False, "true", 1):
        assert c.post(endpoint, headers=owner, json={"confirmed": value}).status_code == 422
    monkeypatch.delenv("SMARTQUEUE_ENABLE_TEST_MEDIA_PURGE")
    assert c.post(endpoint, headers=owner, json={"confirmed": True}).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_PURGE", "true")
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    assert c.post(endpoint, headers=owner, json={"confirmed": True}).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    assert source.exists() and derivative.exists()

    def purge(_: int) -> dict:
        response = c.post(endpoint, headers=owner, json={"confirmed": True})
        assert response.status_code == 200, response.text
        assert "no-store" in response.headers["cache-control"].split(", ")
        return response.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.map(purge, range(2))
    assert first == second and first["media_id"] == str(mid)
    assert first["completed_at"].endswith("Z")
    assert c.get(endpoint, headers=owner).json() == {"status": "complete", "completed_at": first["completed_at"]}
    assert not source.exists() and not derivative.exists()
    with Session(c.app.state.engine) as db:
        row, processing = db.get(BusinessMedia, mid), db.get(BusinessMediaProcessing, mid)
        assert row and row.status == "withdrawn" and processing and processing.charged_bytes > 0
        events = db.scalars(select(WorkspaceAudit.action).where(WorkspaceAudit.subject_id == mid)).all()
        assert events.count("test_business_media_purged") == 1
        assert events.count("test_business_media_purge_requested") == 1


def test_partial_failure_resumes_only_on_original_storage(
    schedule_client: TestClient, purge_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    c = schedule_client
    owner, mid, source, derivative = _seed(c, purge_stores)
    _withdraw(c, owner, mid)
    endpoint = _path(mid) + "/test-purge"
    real_remove = media_purge_api._remove

    def fail_source(directory: int, target: media_purge_api.Target, snapshot: os.stat_result | None) -> None:
        if target.name == source.name:
            raise OSError("synthetic interrupted purge")
        real_remove(directory, target, snapshot)

    with monkeypatch.context() as scoped:
        scoped.setattr(media_purge_api, "_remove", fail_source)
        assert c.post(endpoint, headers=owner, json={"confirmed": True}).status_code == 503
    assert source.exists() and not derivative.exists()
    assert c.get(endpoint, headers=owner).json() == {"status": "pending", "completed_at": None}
    remaining_bytes = source.read_bytes()
    tenant_id = UUID(owner["X-Tenant-ID"])
    with Session(c.app.state.engine) as db:
        receipt = db.get(BusinessTestMediaPurge, (tenant_id, mid))
        assert receipt and receipt.completed_at is None
        tenant = db.get(Tenant, tenant_id)
        assert tenant
        tenant.status = "suspended"
        db.commit()
        assert c.get(endpoint, headers=owner).status_code == 404
        assert c.post(endpoint, headers=owner, json={"confirmed": True}).status_code == 404
        assert source.read_bytes() == remaining_bytes and not derivative.exists()
        tenant.status = "active"
        db.commit()
    assert c.get(endpoint, headers=owner).json() == {"status": "pending", "completed_at": None}
    assert c.get(_path(mid) + "/preview", headers=owner).status_code == 404
    wrong = tmp_path / "replacement-root"
    wrong.mkdir(mode=0o700)
    with monkeypatch.context() as scoped:
        scoped.setenv("SMARTQUEUE_MEDIA_PRIVATE_OUTPUT_DIR", str(wrong))
        assert c.post(endpoint, headers=owner, json={"confirmed": True}).status_code == 503
    assert source.exists()
    assert c.post(endpoint, headers=owner, json={"confirmed": True}).status_code == 200
    assert not source.exists()
    with Session(c.app.state.engine) as db:
        events = db.scalars(select(WorkspaceAudit.action).where(WorkspaceAudit.subject_id == mid)).all()
        assert events.count("test_business_media_purge_requested") == 1
        assert events.count("test_business_media_purged") == 1


def test_purge_does_not_remove_mismatched_links_or_unverified_files(
    schedule_client: TestClient, purge_stores: tuple[Path, Path], tmp_path: Path,
) -> None:
    c = schedule_client
    owner, mid, source, derivative = _seed(c, purge_stores)
    _withdraw(c, owner, mid)
    endpoint = _path(mid) + "/test-purge"
    good = derivative.read_bytes()
    fixture = tmp_path / "unrelated"
    fixture.write_bytes(good)
    derivative.unlink()
    derivative.symlink_to(fixture)
    assert c.post(endpoint, headers=owner, json={"confirmed": True}).status_code == 503
    assert source.exists() and derivative.is_symlink() and fixture.read_bytes() == good
    derivative.unlink()
    derivative.write_bytes(good[:-1] + bytes([good[-1] ^ 1]))
    assert c.post(endpoint, headers=owner, json={"confirmed": True}).status_code == 503
    assert source.exists() and derivative.exists()
    derivative.write_bytes(good)
    assert c.post(endpoint, headers=owner, json={"confirmed": True}).status_code == 200
    assert fixture.read_bytes() == good


def test_purge_waits_for_claimed_work_and_handles_no_derivative(
    schedule_client: TestClient, purge_stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    mid = _upload(c, owner)
    worker = _worker(c, owner, purge_stores)
    claim = worker._claim()
    assert claim and claim.media_id == mid
    _withdraw(c, owner, mid)
    endpoint = _path(mid) + "/test-purge"
    still_processing = c.get(endpoint, headers=owner)
    assert still_processing.status_code == 409
    assert still_processing.json()["code"] == "MEDIA_PURGE_CONFLICT"
    assert c.post(endpoint, headers=owner, json={"confirmed": True}).status_code == 409
    assert len(list(purge_stores[0].iterdir())) == 1 and not list(purge_stores[1].iterdir())
    # Simulate an already sanitized private result arriving after withdrawal.
    result = _encode_png(Raster("png", 1, 1, b"\x14\x50\x8c\xff"), "png")
    assert worker._finish(claim, result) == "failed"
    assert c.get(endpoint, headers=owner).json() == {"status": "ready", "completed_at": None}
    assert c.post(endpoint, headers=owner, json={"confirmed": True}).status_code == 200
    assert not list(purge_stores[0].iterdir()) and not list(purge_stores[1].iterdir())


def test_withdraw_and_purge_leave_other_published_gallery_photo_intact(
    schedule_client: TestClient, purge_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_GALLERY", "true")
    owner, _ = setup(c)
    withdrawn, retained = (_upload(c, owner) for _ in range(2))
    assert _worker(c, owner, purge_stores).drain(max_jobs=2)["ready"] == 2
    for mid in (withdrawn, retained):
        _approved(c, owner, mid)
    assert c.put(_OWNER, headers=owner, json=_payload(withdrawn, retained)).status_code == 200
    listing = f"/api/v1/businesses/{owner['X-Tenant-ID']}/test-gallery"
    gallery = _gallery(c, owner)
    assert c.get(listing).json() == [{"media_id": str(mid)} for mid in (withdrawn, retained)]
    responses = {mid: c.get(f"{gallery}/{mid}") for mid in (withdrawn, retained)}
    assert all(response.status_code == 200 for response in responses.values())

    with Session(c.app.state.engine) as db:
        paths = {}
        for mid in (withdrawn, retained):
            source, processing = db.get(BusinessMedia, mid), db.get(BusinessMediaProcessing, mid)
            assert source is not None and processing is not None
            paths[mid] = purge_stores[0] / source.object_id, purge_stores[1] / processing.artifact_object_id
    originals = {mid: tuple(path.read_bytes() for path in pair) for mid, pair in paths.items()}

    def assert_public_state() -> None:
        assert c.get(listing).json() == [{"media_id": str(retained)}]
        for route in (listing, gallery):
            assert c.get(f"{route}/{withdrawn}").status_code == 404
            photo = c.get(f"{route}/{retained}")
            assert photo.status_code == 200 and photo.content == responses[retained].content
            assert photo.headers["Cache-Control"] == "no-store"

    _withdraw(c, owner, withdrawn)
    assert_public_state()
    assert tuple(path.read_bytes() for path in paths[withdrawn]) == originals[withdrawn]

    purged = c.post(_path(withdrawn) + "/test-purge", headers=owner, json={"confirmed": True})
    assert purged.status_code == 200, purged.text
    assert purged.json()["media_id"] == str(withdrawn)
    assert_public_state()
    assert not any(path.exists() for path in paths[withdrawn])
    assert tuple(path.read_bytes() for path in paths[retained]) == originals[retained]
    assert c.put(_OWNER, headers=owner, json=_payload(withdrawn, retained, version=1)).status_code == 409
    assert_public_state()


def test_test_purge_keeps_intake_byte_accounting_scoped_to_original_business(
    schedule_client: TestClient, purge_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    other, _ = setup(c)
    photo = _encode_png(Raster("png", 1, 1, b"\x14\x50\x8c\xff"), "png")
    monkeypatch.setattr(media_intake_api, "MAX_TENANT_BYTES", len(photo))

    def upload(actor: dict[str, str]):
        return c.post("/api/v1/business-media?purpose=gallery",
                      headers=actor | {"Content-Type": "image/png"}, content=photo)

    created = upload(owner)
    assert created.status_code == 201, created.text
    mid = UUID(created.json()["id"])
    with Session(c.app.state.engine) as db:
        media = db.get(BusinessMedia, mid)
        assert media and media.byte_count == len(photo)
        source = purge_stores[0] / media.object_id
    assert source.read_bytes() == photo
    _withdraw(c, owner, mid)
    endpoint = _path(mid) + "/test-purge"
    purged = c.post(endpoint, headers=owner, json={"confirmed": True})
    assert purged.status_code == 200, purged.text
    assert not source.exists()
    # The test-only purge removes verified bytes, not the historical intake charge.
    denied = upload(owner)
    assert denied.status_code == 409 and denied.json()["code"] == "MEDIA_QUOTA_EXCEEDED"
    independent = upload(other)
    assert independent.status_code == 201, independent.text
    with Session(c.app.state.engine) as db:
        rows = db.scalars(select(BusinessMedia).where(
            BusinessMedia.tenant_id == UUID(owner["X-Tenant-ID"]),
        )).all()
        assert [(row.id, row.status, row.byte_count) for row in rows] == [(mid, "withdrawn", len(photo))]
