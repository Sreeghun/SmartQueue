"""Real PostgreSQL tests for tenant-private raw media intake."""
import base64
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

import app.media_intake_api as intake
from app.models import BusinessMedia, BusinessMediaRate, WorkspaceAudit

from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
_PATH = "/api/v1/business-media"
_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yTGsAAAAASUVORK5CYII="
)


@pytest.fixture
def quarantine(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_INTAKE", "true")
    monkeypatch.setenv("SMARTQUEUE_MEDIA_QUARANTINE_DIR", str(tmp_path))
    return tmp_path


def upload(client: TestClient, actor: dict[str, str], body: bytes = _PNG, kind: str = "image/png"):
    return client.post(_PATH + "?purpose=cover", headers=actor | {"Content-Type": kind}, content=body)


def test_owner_and_manager_upload_only_private_metadata(schedule_client: TestClient, quarantine: Path) -> None:
    c = schedule_client
    owner, _ = setup(c)
    other, _ = setup(c)
    manager = _member(c, owner, "manager")
    receptionist = _member(c, owner, "receptionist")
    outsider = login(c)
    assert upload(c, {}).status_code == 401
    assert upload(c, receptionist).status_code == 403
    assert upload(c, outsider | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404

    received = upload(c, manager)
    assert received.status_code == 201, received.text
    assert received.headers["Cache-Control"] == "no-store"
    view = received.json()
    assert set(view) == {"id", "purpose", "content_type", "byte_count", "status", "created_at", "received_at"}
    assert view["status"] == "quarantined" and view["purpose"] == "cover" and view["byte_count"] == len(_PNG)
    assert view["created_at"].endswith("Z") and view["received_at"].endswith("Z")
    media_id = UUID(view["id"])
    assert c.get(f"{_PATH}/{media_id}", headers=owner).json() == view
    assert c.get(f"{_PATH}/{media_id}", headers=other).status_code == 404
    assert c.get(f"{_PATH}/{media_id}", headers=receptionist).status_code == 403
    assert c.get(_PATH, headers=other).json() == []
    assert c.get(_PATH, headers=owner).json() == [view]
    assert c.get(f"{_PATH}/{media_id}/bytes", headers=owner).status_code == 404

    with Session(c.app.state.engine) as db:
        row = db.get(BusinessMedia, media_id)
        assert row is not None and row.source_sha256 == sha256(_PNG).hexdigest()
        assert [f.name for f in quarantine.iterdir()] == [row.object_id]
        assert (quarantine / row.object_id).read_bytes() == _PNG
        assert row.object_id not in received.text and row.source_sha256 not in received.text
        audit = db.scalar(select(WorkspaceAudit).where(WorkspaceAudit.subject_id == media_id))
        assert audit is not None and audit.action == "business_media_quarantined"
        assert audit.detail == {"purpose": "cover", "content_type": "image/png", "byte_count": len(_PNG)}


def test_unconfigured_and_malformed_requests_leave_no_files(
    schedule_client: TestClient, quarantine: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    monkeypatch.delenv("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_INTAKE")
    assert upload(c, owner).status_code == 503
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_INTAKE", "true")
    assert upload(c, owner, b"GIF", "image/gif").status_code == 415
    assert upload(c, owner, _PNG, "image/jpeg").status_code == 415
    assert upload(c, owner, b"x" * (intake.MAX_BYTES + 1)).status_code == 413
    bad_encoding = c.post(_PATH, headers=owner | {"Content-Type": "image/png", "Content-Encoding": "gzip"}, content=_PNG)
    assert bad_encoding.status_code == 415
    missing = c.build_request("POST", _PATH, headers=owner | {"Content-Type": "image/png"}, content=_PNG)
    del missing.headers["content-length"]
    assert c.send(missing).status_code == 411
    mismatched = c.post(_PATH, headers=owner | {"Content-Type": "image/png", "Content-Length": "1000"}, content=_PNG)
    assert mismatched.status_code == 422
    assert c.get(_PATH, headers=owner).json() == []
    assert list(quarantine.iterdir()) == []


def test_tenant_limits_serialize_concurrent_writes_and_bad_bodies_count(
    schedule_client: TestClient, quarantine: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    other, _ = setup(c)
    monkeypatch.setattr(intake, "MAX_TENANT_ITEMS", 1)
    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = list(pool.map(lambda _: upload(c, owner), range(2)))
    assert sorted(reply.status_code for reply in attempts) == [201, 409]
    assert len(list(quarantine.iterdir())) == 1
    assert len(c.get(_PATH, headers=owner).json()) == 1

    monkeypatch.setattr(intake, "MAX_ATTEMPTS", 2)
    for _ in range(2):
        assert upload(c, other, b"not a PNG").status_code == 415
    rate_limited = upload(c, other)
    assert rate_limited.status_code == 429
    assert rate_limited.json()["code"] == "MEDIA_INTAKE_THROTTLED"
    assert 1 <= int(rate_limited.headers["Retry-After"]) <= 3600
    assert c.get(_PATH, headers=other).json() == []
    with Session(c.app.state.engine) as db:
        rate = db.get(BusinessMediaRate, UUID(other["X-Tenant-ID"]))
        assert rate is not None and rate.attempts == 2


def test_uncertain_storage_failure_keeps_charged_private_reservation(
    schedule_client: TestClient, quarantine: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)

    def failed(*_args, **_kwargs):
        raise OSError("Sensitive host directory should not be exposed")

    monkeypatch.setattr(intake.MediaQuarantine, "put", failed)
    rejected = upload(c, owner)
    assert rejected.status_code == 503
    assert "Sensitive" not in rejected.text
    view, = c.get(_PATH, headers=owner).json()
    assert view["status"] == "receiving" and view["received_at"] is None
    assert list(quarantine.iterdir()) == []
    with Session(c.app.state.engine) as db:
        row = db.get(BusinessMedia, UUID(view["id"]))
        assert row is not None and row.source_sha256 is None
