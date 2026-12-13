"""PostgreSQL acceptance tests for the local-only public sanitized cover."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.media_processing import PNG_SIGNATURE
from app.models import BusinessMediaProcessing, Tenant, WorkspaceAudit

from test_media_review import (
    _approval, _path, _worker, review_stores as private_review_stores, stores as review_dirs_fixture,
)
from test_media_worker import received
from test_schedule_api import schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
stores = review_dirs_fixture
review_stores = private_review_stores
_OWNER = "/api/v1/business-cover-publication"


@pytest.fixture
def cover_stores(review_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch) -> tuple[Path, Path]:
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_COVER_PUBLICATION", "true")
    return review_stores


def _public_path(c: TestClient, owner: dict[str, str]) -> str:
    with Session(c.app.state.engine) as db:
        tenant = db.get(Tenant, UUID(owner["X-Tenant-ID"]))
        assert tenant is not None
        return f"/api/v1/public/businesses/{tenant.slug}/cover"


def _approved(c: TestClient, owner: dict[str, str], mid: UUID) -> bytes:
    path = _path(mid)
    preview = c.get(f"{path}/preview", headers=owner)
    assert preview.status_code == 200, preview.text
    assert c.post(f"{path}/review", headers=owner,
                  json=_approval(preview.headers["x-media-preview-token"])).status_code == 200
    return preview.content


def _payload(mid: UUID, version: int = 0) -> dict[str, int | str]:
    return {"media_id": str(mid), "expected_version": version, "review_revision": 1}


def test_approval_is_not_release_and_only_owner_can_explicitly_publish(
    schedule_client: TestClient, cover_stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    other, _ = setup(c)
    manager = _member(c, owner, "manager")
    mid = received(c, owner)
    assert _worker(c, owner, cover_stores).drain()["ready"] == 1
    body = _payload(mid)
    public = _public_path(c, owner)
    assert c.post(_OWNER, headers=owner, json=body).status_code == 409
    preview = _approved(c, owner, mid)
    assert c.get(public).status_code == 404
    assert c.post(_OWNER, json=body).status_code == 401
    assert c.post(_OWNER, headers=manager, json=body).status_code == 403
    assert c.post(_OWNER, headers=other, json=body).status_code == 409
    assert c.post(_OWNER, headers=owner, json=body | {"review_revision": 2}).status_code == 422
    posted = c.post(_OWNER, headers=owner, json=body)
    assert posted.status_code == 200, posted.text
    assert posted.json() == {
        "version": 1, "media_id": str(mid), "review_revision": 1, "approval_current": True,
    }
    assert c.get(_OWNER, headers=owner).json() == posted.json()
    released = c.get(public)
    assert released.status_code == 200, released.text
    assert released.content == preview and released.content.startswith(PNG_SIGNATURE)
    assert released.headers["content-type"] == "image/png"
    assert released.headers["cache-control"] == "no-store"
    assert released.headers["x-content-type-options"] == "nosniff"
    assert released.headers["x-robots-tag"] == "noindex, nofollow, noarchive"
    assert c.get(_public_path(c, other)).status_code == 404
    assert c.get(f"{_path(mid)}/preview").status_code == 401
    assert c.post(f"{_OWNER}/revoke", headers=owner, json={"expected_version": 0}).status_code == 409
    revoke = c.post(f"{_OWNER}/revoke", headers=owner, json={"expected_version": 1})
    assert revoke.status_code == 200 and revoke.json()["version"] == 2
    assert c.get(public).status_code == 404
    assert c.get(f"{_path(mid)}/review", headers=owner).json()["review"] == "approved"
    with Session(c.app.state.engine) as db:
        events = set(db.scalars(select(WorkspaceAudit.action).where(WorkspaceAudit.subject_id == mid)))
        assert {"business_cover_published", "business_cover_unpublished"} <= events


def test_public_read_checks_latest_review_storage_tenant_status_and_feature_flag(
    schedule_client: TestClient, cover_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    mid = received(c, owner)
    assert _worker(c, owner, cover_stores).drain()["ready"] == 1
    _approved(c, owner, mid)
    public = _public_path(c, owner)
    assert c.post(_OWNER, headers=owner, json=_payload(mid)).status_code == 200
    with Session(c.app.state.engine) as db:
        artifact = db.get(BusinessMediaProcessing, mid)
        assert artifact is not None
        path = cover_stores[1] / artifact.artifact_object_id
        tenant = db.get(Tenant, UUID(owner["X-Tenant-ID"]))
        assert tenant is not None
        tenant.status = "suspended"
        db.commit()
        assert c.get(public).status_code == 404
        tenant.status = "active"
        db.commit()
    original = path.read_bytes()
    path.write_bytes(original[:-1] + bytes([original[-1] ^ 1]))
    assert c.get(public).status_code == 404
    path.write_bytes(original)
    monkeypatch.delenv("SMARTQUEUE_ENABLE_TEST_MEDIA_COVER_PUBLICATION")
    assert c.get(public).status_code == 404
    assert c.get(_OWNER, headers=owner).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_COVER_PUBLICATION", "true")
    monkeypatch.setenv("SMARTQUEUE_ENV", "development")
    assert c.get(public).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    assert c.get(public).status_code == 200
    rev = c.post(f"{_path(mid)}/review", headers=owner,
                 json={"expected_revision": 1, "decision": "revoke"})
    assert rev.status_code == 200, rev.text
    assert c.get(public).status_code == 404
    state = c.get(_OWNER, headers=owner)
    assert state.json()["approval_current"] is False and state.json()["media_id"] == str(mid)
    assert c.post(_OWNER, headers=owner, json=_payload(mid, 1)).status_code == 409
    path.unlink()
    assert c.post(f"{_OWNER}/revoke", headers=owner, json={"expected_version": 1}).status_code == 200


def test_gallery_is_not_eligible_and_concurrent_cover_replacements_serialize(
    schedule_client: TestClient, cover_stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    mid = received(c, owner)
    other = received(c, owner)
    gallery = c.post("/api/v1/business-media?purpose=gallery", headers=owner | {"Content-Type": "image/jpeg"},
                     content=b"\xff\xd8\xffsynthetic-only raster for unit adapters")
    assert gallery.status_code == 201, gallery.text
    gallery_id = UUID(gallery.json()["id"])
    assert _worker(c, owner, cover_stores).drain(max_jobs=3)["ready"] == 3
    for photo in (mid, other, gallery_id):
        _approved(c, owner, photo)
    assert c.post(_OWNER, headers=owner, json=_payload(gallery_id)).status_code == 409

    def publish(photo_id: UUID) -> int:
        return c.post(_OWNER, headers=owner, json=_payload(photo_id)).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sorted(executor.map(publish, (mid, other))) == [200, 409]
    state = c.get(_OWNER, headers=owner).json()
    assert state["version"] == 1
    replacement = other if state["media_id"] == str(mid) else mid
    assert c.post(_OWNER, headers=owner, json=_payload(replacement, 1)).json()["version"] == 2
    assert c.get(_public_path(c, owner)).status_code == 200




def test_owner_withdrawal_blocks_preview_and_published_cover_without_removing_bytes(
    schedule_client: TestClient, cover_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    other, _ = setup(c)
    manager = _member(c, owner, "manager")
    mid = received(c, owner)
    path = _path(mid)
    target = f"{path}/withdraw"
    public = _public_path(c, owner)
    worker = _worker(c, owner, cover_stores)
    assert worker.drain()["ready"] == 1
    _approved(c, owner, mid)
    assert c.post(_OWNER, headers=owner, json=_payload(mid)).status_code == 200
    assert c.get(public).status_code == 200
    prior_files = {p: p.stat().st_size for directory in cover_stores for p in directory.iterdir()}
    assert len(prior_files) == 2
    assert c.post(target, headers=owner, json={"confirmed": True}).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_WITHDRAWAL", "true")
    monkeypatch.setenv("SMARTQUEUE_ENV", "development")
    assert c.post(target, headers=owner, json={"confirmed": True}).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    assert c.post(target, json={"confirmed": True}).status_code == 401
    assert c.post(target, headers=manager, json={"confirmed": True}).status_code == 403
    assert c.post(target, headers=other, json={"confirmed": True}).status_code == 404
    assert c.post(target, headers=owner, json={"confirmed": False}).status_code == 422

    def withdraw(_: int) -> dict:
        reply = c.post(target, headers=owner, json={"confirmed": True})
        assert reply.status_code == 200 and "no-store" in reply.headers["Cache-Control"]
        return reply.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.map(withdraw, range(2))
    assert first == second == c.get(path, headers=owner).json()
    assert first["status"] == "withdrawn"
    assert c.get(f"{path}/preview", headers=owner).status_code == 404
    assert c.get(f"{path}/review", headers=owner).status_code == 404
    assert c.get(public).status_code == 404
    assert c.get(_OWNER, headers=owner).json()["approval_current"] is False
    assert c.post(_OWNER, headers=owner, json=_payload(mid, 1)).status_code == 409
    assert all(p.stat().st_size == n for p, n in prior_files.items())
    with Session(c.app.state.engine) as db:
        audits = db.scalars(select(WorkspaceAudit.action).where(WorkspaceAudit.subject_id == mid)).all()
        assert audits.count("business_media_withdrawn") == 1


def test_withdrawn_photos_are_not_claimed_and_inflight_work_cannot_write(
    schedule_client: TestClient, cover_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_WITHDRAWAL", "true")
    owner, _ = setup(c)
    worker = _worker(c, owner, cover_stores)
    active_id = received(c, owner)
    claim = worker._claim()
    assert claim is not None and claim.media_id == active_id
    waiting_id = received(c, owner)
    for mid in (active_id, waiting_id):
        assert c.post(f"{_path(mid)}/withdraw", headers=owner, json={"confirmed": True}).status_code == 200
    assert worker._claim() is None
    assert worker._finish(claim, b"would have been written") == "failed"
    assert not list(cover_stores[1].iterdir())
    with Session(c.app.state.engine) as db:
        receipt = db.get(BusinessMediaProcessing, active_id)
        assert receipt is not None and receipt.state == "failed" and receipt.charged_bytes == 0


def test_replacement_cover_withdrawal_wins_over_visibility_and_leaves_neighbor_intact(
    schedule_client: TestClient, cover_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_WITHDRAWAL", "true")
    owner, _ = setup(c)
    neighbor, _ = setup(c)
    original, replacement = (received(c, owner) for _ in range(2))
    other = received(c, neighbor)
    assert _worker(c, owner, cover_stores).drain(max_jobs=2) == {"ready": 2}
    assert _worker(c, neighbor, cover_stores).drain() == {"ready": 1}
    original_png = _approved(c, owner, original)
    _approved(c, owner, replacement)
    neighbor_png = _approved(c, neighbor, other)
    assert c.post(_OWNER, headers=owner, json=_payload(original)).status_code == 200
    assert c.post(_OWNER, headers=neighbor, json=_payload(other)).status_code == 200
    owner_public, neighbor_public = _public_path(c, owner), _public_path(c, neighbor)
    neighbor_receipt = c.get(_OWNER, headers=neighbor).json()
    assert c.get(owner_public).content == original_png
    assert c.get(neighbor_public).content == neighbor_png

    ready = Barrier(2)

    def publish() -> int:
        ready.wait(timeout=5)
        return c.post(_OWNER, headers=owner, json=_payload(replacement, 1)).status_code

    def withdraw() -> int:
        ready.wait(timeout=5)
        return c.post(_path(replacement) + "/withdraw", headers=owner, json={"confirmed": True}).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        replacing, withdrawing = pool.submit(publish), pool.submit(withdraw)
        assert withdrawing.result(timeout=10) == 200
        result = replacing.result(timeout=10)
    assert result in {200, 409}
    state = c.get(_OWNER, headers=owner).json()
    shown = c.get(owner_public)
    if result == 200:
        # The replacement committed first, then withdrawal hid it. Never
        # silently fall back to a formerly selected cover.
        assert state["media_id"] == str(replacement) and state["version"] == 2
        assert state["approval_current"] is False
        assert shown.status_code == 404 and PNG_SIGNATURE not in shown.content
    else:
        # Withdrawal committed first; failed publication left the old cover.
        assert state["media_id"] == str(original) and state["version"] == 1
        assert state["approval_current"] is True
        assert shown.status_code == 200 and shown.content == original_png

    assert c.post(_OWNER, headers=owner, json=_payload(replacement, state["version"])).status_code == 409
    assert c.get(_OWNER, headers=owner).json() == state
    assert c.get(_path(replacement), headers=owner).json()["status"] == "withdrawn"
    assert c.get(_path(replacement) + "/preview", headers=owner).status_code == 404
    assert c.get(_OWNER, headers=neighbor).json() == neighbor_receipt
    visible_neighbor = c.get(neighbor_public)
    assert visible_neighbor.status_code == 200 and visible_neighbor.content == neighbor_png
    assert visible_neighbor.headers["cache-control"] == "no-store"
