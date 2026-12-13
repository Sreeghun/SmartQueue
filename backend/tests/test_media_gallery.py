"""PostgreSQL tests for explicit publication of a test-only sanitized gallery."""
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

from test_media_cover import _approved, _public_path
from test_media_review import _path, _worker
from test_media_review import review_stores as private_review_stores
from test_media_review import stores as review_dirs_fixture
from test_schedule_api import schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
stores = review_dirs_fixture
review_stores = private_review_stores
_FLAG = "SMARTQUEUE_ENABLE_TEST_MEDIA_GALLERY"
_OWNER = "/api/v1/test-business-gallery"
_SOURCE = b"\xff\xd8\xffsynthetic-only raster for unit adapters"


@pytest.fixture
def gallery_stores(review_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch) -> tuple[Path, Path]:
    monkeypatch.setenv(_FLAG, "true")
    return review_stores


def _upload(c: TestClient, actor: dict[str, str], purpose: str = "gallery") -> UUID:
    r = c.post(f"/api/v1/business-media?purpose={purpose}", headers=actor | {"Content-Type": "image/jpeg"},
               content=_SOURCE)
    assert r.status_code == 201, r.text
    return UUID(r.json()["id"])


def _payload(*media: UUID, version: int = 0) -> dict:
    return {"expected_version": version, "media_ids": [str(mid) for mid in media]}


def _gallery(c: TestClient, actor: dict[str, str]) -> str:
    return _public_path(c, actor).removesuffix("/cover") + "/test-gallery"


def test_gallery_is_private_until_owner_explicitly_releases_approved_tenant_photos(
    schedule_client: TestClient, gallery_stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    outsider, _ = setup(c)
    manager = _member(c, owner, "manager")
    public = _gallery(c, owner)
    first, second, cover = (_upload(c, owner), _upload(c, owner), _upload(c, owner, "cover"))
    outside = _upload(c, outsider)
    assert _worker(c, owner, gallery_stores).drain(max_jobs=3)["ready"] == 3
    assert _worker(c, outsider, gallery_stores).drain()["ready"] == 1
    assert c.put(_OWNER, headers=owner, json=_payload(first)).status_code == 409
    png = _approved(c, owner, first)
    _approved(c, owner, second)
    _approved(c, owner, cover)
    _approved(c, outsider, outside)
    assert c.get(public).json() == []
    assert c.get(f"{public}/{first}").status_code == 404
    assert c.get(_OWNER).status_code == 401
    assert c.get(_OWNER, headers=manager).status_code == 403
    assert c.put(_OWNER, headers=manager, json=_payload(first)).status_code == 403
    assert c.put(_OWNER, headers=owner, json=_payload(cover)).status_code == 409
    assert c.put(_OWNER, headers=owner, json=_payload(first, outside)).status_code == 409
    assert c.put(_OWNER, headers=outsider, json=_payload(first)).status_code == 409
    assert c.put(_OWNER, headers=owner, json=_payload(first, first)).status_code == 422
    assert c.put(_OWNER, headers=owner, json=_payload(first, second, cover, outside, first, second, cover)
                 ).status_code == 422
    selected = [{"media_id": str(mid), "approval_current": True} for mid in (second, first)]
    r = c.put(_OWNER, headers=owner, json=_payload(second, first))
    assert r.status_code == 200, r.text
    assert r.json()["version"] == 1 and r.json()["selected"] == selected
    assert set(r.json()["approved_candidates"]) == {str(first), str(second)}
    profile_gallery = f"/api/v1/businesses/{owner['X-Tenant-ID']}/test-gallery"
    listing = c.get(public)
    assert listing.json() == [{"media_id": str(second)}, {"media_id": str(first)}]
    assert listing.headers["cache-control"] == "no-store"
    assert c.get(profile_gallery).json() == listing.json()
    assert c.get(f"{profile_gallery}/{first}").content == png
    assert c.get(f"{profile_gallery}/{outside}").status_code == 404
    assert c.get(f"/api/v1/businesses/{outsider['X-Tenant-ID']}/test-gallery/{first}").status_code == 404
    assert c.get(_gallery(c, outsider)).json() == []
    assert c.get(f"{_gallery(c, outsider)}/{first}").status_code == 404
    image = c.get(f"{public}/{first}")
    assert image.status_code == 200 and image.content == png and image.content.startswith(PNG_SIGNATURE)
    assert _SOURCE not in image.content
    assert image.headers["content-type"] == "image/png"
    assert image.headers["cache-control"] == "no-store"
    assert image.headers["x-content-type-options"] == "nosniff"
    assert image.headers["x-robots-tag"] == "noindex, nofollow, noarchive"


def test_versioned_replacement_serializes_and_supports_explicit_unpublish(
    schedule_client: TestClient, gallery_stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    photos = [_upload(c, owner) for _ in range(6)]
    worker = _worker(c, owner, gallery_stores)
    assert worker.drain(max_jobs=5)["ready"] == 5
    assert worker.drain()["ready"] == 1
    for photo in photos:
        _approved(c, owner, photo)

    def save(order: list[UUID]) -> int:
        return c.put(_OWNER, headers=owner, json=_payload(*order)).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(save, [photos, photos[::-1]])) == [200, 409]
    public = _gallery(c, owner)
    actual = c.get(public).json()
    assert [x["media_id"] for x in actual] in [list(map(str, order)) for order in (photos, photos[::-1])]
    assert c.put(_OWNER, headers=owner, json=_payload()).status_code == 409
    current = c.get(_OWNER, headers=owner).json()
    assert current["version"] == 1 and len(current["selected"]) == 6
    same = c.put(_OWNER, headers=owner, json=_payload(
        *(UUID(item["media_id"]) for item in actual), version=1)).json()
    assert same["version"] == 1
    reordered = c.put(_OWNER, headers=owner, json=_payload(
        *(UUID(item["media_id"]) for item in reversed(actual)), version=1))
    assert reordered.status_code == 200 and reordered.json()["version"] == 2
    assert c.get(public).json() == list(reversed(actual))
    removed = c.put(_OWNER, headers=owner, json=_payload(version=2))
    assert removed.status_code == 200 and removed.json()["version"] == 3
    assert c.get(public).json() == []
    assert c.get(f"{public}/{photos[0]}").status_code == 404
    with Session(c.app.state.engine) as db:
        actions = db.scalars(select(WorkspaceAudit.action).where(
            WorkspaceAudit.tenant_id == UUID(owner["X-Tenant-ID"]),
            WorkspaceAudit.action == "test_business_gallery_updated",
        )).all()
        assert len(actions) == 3


def test_gallery_fails_closed_on_flag_environment_storage_and_review_changes(
    schedule_client: TestClient, gallery_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    public = _gallery(c, owner)
    revoked, withdrawn, retained = (_upload(c, owner) for _ in range(3))
    assert _worker(c, owner, gallery_stores).drain(max_jobs=3)["ready"] == 3
    for photo in (revoked, withdrawn):
        _approved(c, owner, photo)
    retained_png = _approved(c, owner, retained)
    assert c.put(_OWNER, headers=owner, json=_payload(revoked, withdrawn, retained)).status_code == 200
    monkeypatch.delenv(_FLAG)
    profile_gallery = f"/api/v1/businesses/{owner['X-Tenant-ID']}/test-gallery"
    assert c.get(profile_gallery).status_code == 404
    assert c.get(public).status_code == 404 and c.get(_OWNER, headers=owner).status_code == 404
    monkeypatch.setenv(_FLAG, "true")
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    assert c.get(f"{profile_gallery}/{revoked}").status_code == 404
    assert c.get(public).status_code == 404 and c.get(f"{public}/{revoked}").status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    with Session(c.app.state.engine) as db:
        artifact = db.get(BusinessMediaProcessing, revoked)
        assert artifact is not None
        path = gallery_stores[1] / artifact.artifact_object_id
    png = path.read_bytes()
    path.write_bytes(png[:-1] + bytes([png[-1] ^ 1]))
    assert c.get(f"{public}/{revoked}").status_code == 404
    path.write_bytes(png)
    r = c.post(f"{_path(revoked)}/review", headers=owner, json={"expected_revision": 1, "decision": "revoke"})
    assert r.status_code == 200, r.text
    assert c.get(public).json() == [{"media_id": str(mid)} for mid in (withdrawn, retained)]
    assert c.get(f"{public}/{revoked}").status_code == 404
    assert c.get(f"{profile_gallery}/{revoked}").status_code == 404
    for gallery in (public, profile_gallery):
        visible = c.get(f"{gallery}/{withdrawn}")
        assert visible.status_code == 200 and visible.headers["cache-control"] == "no-store"
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_WITHDRAWAL", "true")
    r = c.post(f"{_path(withdrawn)}/withdraw", headers=owner, json={"confirmed": True})
    assert r.status_code == 200, r.text
    for gallery in (public, profile_gallery):
        listing = c.get(gallery)
        assert listing.status_code == 200
        assert listing.json() == [{"media_id": str(retained)}]
        assert listing.headers["cache-control"] == "no-store"
        denied = c.get(f"{gallery}/{withdrawn}", headers={"If-None-Match": "*"})
        assert denied.status_code == 404
        assert PNG_SIGNATURE not in denied.content
        sibling = c.get(f"{gallery}/{retained}")
        assert sibling.status_code == 200 and sibling.content == retained_png
        assert sibling.headers["cache-control"] == "no-store"
        assert sibling.headers["x-content-type-options"] == "nosniff"
    state = c.get(_OWNER, headers=owner).json()
    assert state["approved_candidates"] == [str(retained)]
    assert state["selected"] == [
        {"media_id": str(revoked), "approval_current": False},
        {"media_id": str(withdrawn), "approval_current": False},
        {"media_id": str(retained), "approval_current": True},
    ]
    assert c.put(_OWNER, headers=owner, json=_payload(revoked, withdrawn, version=1)).status_code == 409
    assert c.put(_OWNER, headers=owner, json=_payload(version=1)).status_code == 200


def test_cover_unpublish_and_republish_do_not_change_published_gallery(
    schedule_client: TestClient, gallery_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    cover_owner = "/api/v1/business-cover-publication"
    public_cover = _public_path(c, owner)
    galleries = (_gallery(c, owner), f"/api/v1/businesses/{owner['X-Tenant-ID']}/test-gallery")
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_COVER_PUBLICATION", "true")
    cover, gallery = _upload(c, owner, "cover"), _upload(c, owner)
    assert _worker(c, owner, gallery_stores).drain(max_jobs=2)["ready"] == 2
    cover_png, gallery_png = _approved(c, owner, cover), _approved(c, owner, gallery)
    assert c.get(public_cover).status_code == 404
    assert all(c.get(path).json() == [] for path in galleries)

    payload = {"media_id": str(cover), "expected_version": 0, "review_revision": 1}
    published = c.post(cover_owner, headers=owner, json=payload)
    assert published.status_code == 200 and published.json()["version"] == 1
    assert c.put(_OWNER, headers=owner, json=_payload(gallery)).status_code == 200
    gallery_state = c.get(_OWNER, headers=owner).json()

    def assert_gallery_unchanged() -> None:
        assert c.get(_OWNER, headers=owner).json() == gallery_state
        for path in galleries:
            listing = c.get(path)
            assert listing.status_code == 200 and listing.json() == [{"media_id": str(gallery)}]
            asset = c.get(f"{path}/{gallery}")
            assert asset.status_code == 200 and asset.content == gallery_png
            assert asset.headers["cache-control"] == "no-store"

    assert_gallery_unchanged()
    assert c.get(public_cover).content == cover_png
    unpublish = c.post(f"{cover_owner}/revoke", headers=owner, json={"expected_version": 1})
    assert unpublish.status_code == 200 and unpublish.json()["version"] == 2
    assert c.get(public_cover).status_code == 404
    assert c.get(f"{_path(cover)}/review", headers=owner).json()["review"] == "approved"
    assert_gallery_unchanged()

    assert c.post(cover_owner, headers=owner, json=payload).status_code == 409
    assert c.get(public_cover).status_code == 404
    republish = c.post(cover_owner, headers=owner, json=payload | {"expected_version": 2})
    assert republish.status_code == 200 and republish.json()["version"] == 3
    assert c.get(public_cover).content == cover_png
    assert_gallery_unchanged()


def test_gallery_selection_racing_revocation_cannot_restore_approval(
    schedule_client: TestClient, gallery_stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    neighbor, _ = setup(c)
    target, retained = (_upload(c, owner) for _ in range(2))
    other = _upload(c, neighbor)
    assert _worker(c, owner, gallery_stores).drain(max_jobs=2)["ready"] == 2
    assert _worker(c, neighbor, gallery_stores).drain()["ready"] == 1
    target_path = _path(target)
    old_preview = c.get(f"{target_path}/preview", headers=owner)
    assert old_preview.status_code == 200
    old_approval = {"expected_revision": 0, "decision": "approve",
                    "preview_token": old_preview.headers["x-media-preview-token"]}
    assert c.post(f"{target_path}/review", headers=owner, json=old_approval).status_code == 200
    retained_png = _approved(c, owner, retained)
    other_png = _approved(c, neighbor, other)
    assert c.put(_OWNER, headers=owner, json=_payload(retained)).status_code == 200
    assert c.put(_OWNER, headers=neighbor, json=_payload(other)).status_code == 200
    other_receipt = c.get(_OWNER, headers=neighbor).json()
    ready = Barrier(2)

    def publish() -> int:
        ready.wait(timeout=5)
        return c.put(_OWNER, headers=owner, json=_payload(target, retained, version=1)).status_code

    def revoke() -> int:
        ready.wait(timeout=5)
        return c.post(f"{target_path}/review", headers=owner,
                      json={"expected_revision": 1, "decision": "revoke"}).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        published, revoked = pool.submit(publish), pool.submit(revoke)
        assert revoked.result(timeout=10) == 200
        publish_status = published.result(timeout=10)
        assert publish_status in {200, 409}
    version = 2 if publish_status == 200 else 1
    revoked_receipt = c.get(f"{target_path}/review", headers=owner).json()
    assert (revoked_receipt["review"], revoked_receipt["revision"]) == ("revoked", 2)
    assert c.get(f"{target_path}/preview", headers=owner).status_code == 404
    assert c.post(f"{target_path}/review", headers=owner, json=old_approval).status_code == 409
    assert c.put(_OWNER, headers=owner, json=_payload(target, retained, version=version)).status_code == 409
    for gallery in (_gallery(c, owner), f"/api/v1/businesses/{owner['X-Tenant-ID']}/test-gallery"):
        assert c.get(gallery).json() == [{"media_id": str(retained)}]
        denied = c.get(f"{gallery}/{target}")
        assert denied.status_code == 404 and PNG_SIGNATURE not in denied.content
        assert c.get(f"{gallery}/{retained}").content == retained_png
    assert c.get(_OWNER, headers=neighbor).json() == other_receipt
    assert c.get(f"{_gallery(c, neighbor)}/{other}").content == other_png
    with Session(c.app.state.engine) as db:
        revocations = db.scalars(select(WorkspaceAudit.id).where(
            WorkspaceAudit.tenant_id == UUID(owner["X-Tenant-ID"]),
            WorkspaceAudit.subject_id == target,
            WorkspaceAudit.action == "business_media_review_revoke",
        )).all()
        assert len(revocations) == 1


def test_suspended_business_hides_gallery_without_disturbing_neighbor(
    schedule_client: TestClient, gallery_stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    neighbor, _ = setup(c)
    photo, neighboring_photo = _upload(c, owner), _upload(c, neighbor)
    for actor, image in ((owner, photo), (neighbor, neighboring_photo)):
        assert _worker(c, actor, gallery_stores).drain()["ready"] == 1
        _approved(c, actor, image)
        assert c.put(_OWNER, headers=actor, json=_payload(image)).status_code == 200

    public = (_gallery(c, owner), f"/api/v1/businesses/{owner['X-Tenant-ID']}/test-gallery")
    other = (_gallery(c, neighbor), f"/api/v1/businesses/{neighbor['X-Tenant-ID']}/test-gallery")
    owner_snapshot = c.get(_OWNER, headers=owner).json()
    neighbor_snapshot = c.get(_OWNER, headers=neighbor).json()
    for alias in public:
        assert c.get(alias).json() == [{"media_id": str(photo)}]
        assert c.get(f"{alias}/{photo}").status_code == 200
    neighbor_image = c.get(f"{other[0]}/{neighboring_photo}")
    assert neighbor_image.status_code == 200 and neighbor_image.content.startswith(PNG_SIGNATURE)

    def set_status(status: str) -> None:
        with Session(c.app.state.engine) as db, db.begin():
            business = db.get(Tenant, UUID(owner["X-Tenant-ID"]))
            assert business is not None
            business.status = status

    set_status("suspended")
    for alias in public:
        listing = c.get(alias)
        assert listing.status_code == 200 and listing.json() == []
        assert listing.headers["cache-control"] == "no-store"
        image = c.get(f"{alias}/{photo}")
        assert image.status_code == 404 and PNG_SIGNATURE not in image.content
    assert c.get(_OWNER, headers=owner).status_code == 404
    assert c.put(_OWNER, headers=owner, json=_payload(version=1)).status_code == 404

    for alias in other:
        assert c.get(alias).json() == [{"media_id": str(neighboring_photo)}]
        image = c.get(f"{alias}/{neighboring_photo}")
        assert image.status_code == 200 and image.content == neighbor_image.content
        assert image.headers["cache-control"] == "no-store"
    assert c.get(_OWNER, headers=neighbor).json() == neighbor_snapshot
    set_status("active")
    assert c.get(_OWNER, headers=owner).json() == owner_snapshot


def test_revocation_during_derivative_outage_survives_storage_recovery(
    schedule_client: TestClient, gallery_stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    target, retained = (_upload(c, owner) for _ in range(2))
    assert _worker(c, owner, gallery_stores).drain(max_jobs=2) == {"ready": 2}
    _approved(c, owner, target)
    retained_png = _approved(c, owner, retained)
    assert c.put(_OWNER, headers=owner, json=_payload(target, retained)).status_code == 200
    aliases = (_gallery(c, owner), f"/api/v1/businesses/{owner['X-Tenant-ID']}/test-gallery")
    preview = f"{_path(target)}/preview"
    review = f"{_path(target)}/review"
    shown = c.get(preview, headers=owner)
    assert shown.status_code == 200 and shown.content.startswith(PNG_SIGNATURE)
    for alias in aliases:
        assert c.get(f"{alias}/{target}").content == shown.content
        assert c.get(f"{alias}/{retained}").content == retained_png

    output = gallery_stores[1]
    disconnected = output.with_name(output.name + "-offline")
    output.rename(disconnected)
    try:
        unavailable = c.get(preview, headers=owner)
        assert unavailable.status_code == 503
        assert "x-media-preview-token" not in unavailable.headers
        for alias in aliases:
            unavailable = c.get(f"{alias}/{target}")
            assert unavailable.status_code == 404 and PNG_SIGNATURE not in unavailable.content
        revoked = c.post(review, headers=owner, json={"decision": "revoke", "expected_revision": 1})
        assert revoked.status_code == 200, revoked.text
        assert (revoked.json()["review"], revoked.json()["revision"]) == ("revoked", 2)
    finally:
        disconnected.rename(output)

    # The first bytes were never deleted, but reconnecting storage cannot revive approval.
    assert len(list(output.iterdir())) == 2
    assert c.get(review, headers=owner).json()["review"] == "revoked"
    denied_preview = c.get(preview, headers=owner)
    assert denied_preview.status_code == 404 and "x-media-preview-token" not in denied_preview.headers
    assert c.put(_OWNER, headers=owner, json=_payload(target, retained, version=1)).status_code == 409
    for alias in aliases:
        assert c.get(alias).json() == [{"media_id": str(retained)}]
        removed = c.get(f"{alias}/{target}")
        assert removed.status_code == 404 and PNG_SIGNATURE not in removed.content
        sibling = c.get(f"{alias}/{retained}")
        assert sibling.status_code == 200 and sibling.content == retained_png
        assert sibling.headers["cache-control"] == "no-store"
