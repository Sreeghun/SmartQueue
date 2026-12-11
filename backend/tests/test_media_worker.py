"""Private worker integration checks against disposable PostgreSQL only."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import os
import sys
from pathlib import Path
from socket import AF_INET, SOCK_STREAM, socket
from threading import Lock
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

import app.media_worker as media_worker
from app.media_clamd import ClamdScanner
from app.media_pillow import PillowRasterDecoder
from app.media_processing import PNG_SIGNATURE, Raster, ScanVerdict
from app.models import BusinessMedia, BusinessMediaProcessing

from test_media_intake_api import upload
from test_schedule_api import schedule_client as booking_fixture, setup

schedule_client = booking_fixture
_SOURCE = b"\xff\xd8\xffsynthetic-only raster for unit adapters"


class FixtureScanner:
    def __init__(self, verdict: ScanVerdict = ScanVerdict.CLEAN) -> None:
        self.verdict = verdict
        self.input: list[bytes] = []
        self.lock = Lock()

    def scan(self, data: bytes) -> ScanVerdict:
        with self.lock:
            self.input.append(data)
        return self.verdict


class FixtureDecoder:
    def decode(self, data: bytes, *, max_axis: int, max_pixels: int) -> Raster:
        assert data == _SOURCE
        return Raster("jpeg", 1, 1, b"\x80\x40\x10\xff")


@pytest.fixture
def stores(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, Path]:
    source, dest = tmp_path / "private-incoming", tmp_path / "private-derivatives"
    source.mkdir(mode=0o700)
    dest.mkdir(mode=0o700)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_INTAKE", "true")
    monkeypatch.setenv("SMARTQUEUE_MEDIA_QUARANTINE_DIR", str(source))
    return source, dest


def received(client: TestClient, owner: dict[str, str], data: bytes = _SOURCE) -> UUID:
    res = upload(client, owner, data, kind="image/jpeg")
    assert res.status_code == 201, res.text
    assert res.json()["status"] == "quarantined"
    return UUID(res.json()["id"])


def test_concurrent_workers_claim_once_and_do_not_publish(
    schedule_client: TestClient, stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    outsider, _ = setup(c)
    media_id = received(c, owner)
    unrelated = received(c, outsider)
    scanner = FixtureScanner()
    worker = media_worker.MediaWorker(c.app.state.engine, *stores, tenant_id=UUID(owner["X-Tenant-ID"]),
                                      scanner=scanner, decoder=FixtureDecoder())
    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(lambda _: worker.drain(), range(2)))
    assert sum(counts["ready"] for counts in results) == 1
    assert scanner.input[0] == _SOURCE and scanner.input[1].startswith(PNG_SIGNATURE) and len(scanner.input) == 2
    with Session(c.app.state.engine) as db:
        row = db.get(BusinessMediaProcessing, media_id)
        assert row is not None and row.state == "ready" and row.failure_reason is None
        assert db.get(BusinessMediaProcessing, unrelated) is None
        derivative = stores[1] / row.artifact_object_id
        assert row.charged_bytes == len(derivative.read_bytes())
        assert row.artifact_sha256 == sha256(derivative.read_bytes()).hexdigest()
    assert c.get(f"/api/v1/business-media/{media_id}", headers=owner).json()["status"] == "quarantined"
    assert c.get(f"/api/v1/business-media/{media_id}/bytes", headers=owner).status_code == 404


@pytest.mark.parametrize(("verdict", "expected_state", "reason"), [
    (ScanVerdict.INFECTED, "rejected", "malware_detected"),
    (ScanVerdict.UNKNOWN, "failed", "scanner_unavailable"),
])
def test_infection_or_unavailable_scanner_never_writes_derivative(
    schedule_client: TestClient, stores: tuple[Path, Path], verdict: ScanVerdict, expected_state: str, reason: str,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    media_id = received(c, owner)
    scanner = FixtureScanner(verdict)
    worker = media_worker.MediaWorker(c.app.state.engine, *stores, tenant_id=UUID(owner["X-Tenant-ID"]),
                                      scanner=scanner, decoder=FixtureDecoder())
    assert worker.drain()[expected_state] == 1
    assert not worker.drain()
    assert scanner.input == [_SOURCE] and list(stores[1].iterdir()) == []
    with Session(c.app.state.engine) as db:
        row = db.get(BusinessMediaProcessing, media_id)
        assert row is not None and row.state == expected_state and row.failure_reason == reason
        assert row.charged_bytes == 0 and row.artifact_sha256 is None


@pytest.mark.parametrize("failed_scan", [3, 4], ids=["source", "derivative"])
def test_mid_batch_scanner_outage_preserves_unclaimed_private_jobs(
    schedule_client: TestClient, stores: tuple[Path, Path], failed_scan: int,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    neighbor, _ = setup(c)
    completed, interrupted, waiting = [received(c, owner) for _ in range(3)]
    other = received(c, neighbor)

    class InterruptedScanner(FixtureScanner):
        def scan(self, data: bytes) -> ScanVerdict:
            super().scan(data)
            return ScanVerdict.CLEAN if len(self.input) < failed_scan else ScanVerdict.UNKNOWN

    scanner = InterruptedScanner()
    tenant_id = UUID(owner["X-Tenant-ID"])
    worker = media_worker.MediaWorker(c.app.state.engine, *stores, tenant_id=tenant_id,
                                      scanner=scanner, decoder=FixtureDecoder())
    assert worker.drain(max_jobs=5) == {"ready": 1, "failed": 1}
    assert len(scanner.input) == failed_scan
    assert len(list(stores[1].iterdir())) == 1
    with Session(c.app.state.engine) as db:
        first = db.get(BusinessMediaProcessing, completed)
        failed = db.get(BusinessMediaProcessing, interrupted)
        assert first is not None and first.state == "ready"
        assert failed is not None and failed.state == "failed" and failed.failure_reason == "scanner_unavailable"
        assert failed.charged_bytes == 0 and failed.artifact_sha256 is None
        failure_claim = failed.claim_id
        assert db.get(BusinessMediaProcessing, waiting) is None
        assert db.get(BusinessMediaProcessing, other) is None

    healthy = FixtureScanner()
    restarted = media_worker.MediaWorker(c.app.state.engine, *stores, tenant_id=tenant_id,
                                         scanner=healthy, decoder=FixtureDecoder())
    assert restarted.drain(max_jobs=5) == {"ready": 1}
    assert len(healthy.input) == 2 and healthy.input[0] == _SOURCE and healthy.input[1].startswith(PNG_SIGNATURE)
    with Session(c.app.state.engine) as db:
        failed = db.get(BusinessMediaProcessing, interrupted)
        recovered = db.get(BusinessMediaProcessing, waiting)
        assert failed is not None and failed.state == "failed" and failed.claim_id == failure_claim
        assert recovered is not None and recovered.state == "ready"
        assert db.get(BusinessMediaProcessing, other) is None
    assert len(list(stores[1].iterdir())) == 2
    for media_id in (completed, interrupted, waiting):
        assert c.get(f"/api/v1/business-media/{media_id}", headers=owner).json()["status"] == "quarantined"
        assert c.get(f"/api/v1/business-media/{media_id}/bytes", headers=owner).status_code == 404


def test_changed_source_bytes_fail_digest_before_scanning(
    schedule_client: TestClient, stores: tuple[Path, Path],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    media_id = received(c, owner)
    with Session(c.app.state.engine) as db:
        record = db.get(BusinessMedia, media_id)
        assert record is not None
        file = stores[0] / record.object_id
    file.write_bytes(_SOURCE[:-1] + b"X")
    scanner = FixtureScanner()
    worker = media_worker.MediaWorker(c.app.state.engine, *stores, tenant_id=UUID(owner["X-Tenant-ID"]),
                                      scanner=scanner, decoder=FixtureDecoder())
    assert worker.drain()["failed"] == 1
    assert scanner.input == []
    assert list(stores[1].iterdir()) == []
    with Session(c.app.state.engine) as db:
        row = db.get(BusinessMediaProcessing, media_id)
        assert row is not None and row.failure_reason == "source_integrity"


def test_real_scanner_and_pillow_make_private_png(
    schedule_client: TestClient, stores: tuple[Path, Path],
) -> None:
    port = os.environ.get("SMARTQUEUE_TEST_REAL_MEDIA_SCANNER_PORT")
    if port is None:
        pytest.skip("Requires the isolated real local ClamAV test service.")
    image = pytest.importorskip("PIL.Image")
    buffer = BytesIO()
    with image.new("RGB", (4, 3), (18, 128, 28)) as synthetic:
        synthetic.save(buffer, format="JPEG")
    c = schedule_client
    owner, _ = setup(c)
    media_id = received(c, owner, buffer.getvalue())
    worker = media_worker.MediaWorker(c.app.state.engine, *stores, tenant_id=UUID(owner["X-Tenant-ID"]),
                                      scanner=ClamdScanner(port=int(port)), decoder=PillowRasterDecoder())
    assert worker.drain() == {"ready": 1}
    with Session(c.app.state.engine) as db:
        result = db.get(BusinessMediaProcessing, media_id)
        assert result is not None and result.state == "ready"
        artifact = stores[1] / result.artifact_object_id
    with image.open(artifact) as preview:
        assert preview.size == (4, 3) and preview.format == "PNG" and preview.info == {}
        preview.load()


def test_worker_quota_and_uncertain_write_fail_closed(
    schedule_client: TestClient, stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    media_id = received(c, owner)
    scanner = FixtureScanner()
    worker = media_worker.MediaWorker(c.app.state.engine, *stores, tenant_id=UUID(owner["X-Tenant-ID"]),
                                      scanner=scanner, decoder=FixtureDecoder())
    with monkeypatch.context() as policy:
        policy.setattr(media_worker, "_MAX_ARTIFACT_TOTAL", media_worker.MAX_PREVIEW_BYTES - 1)
        assert not worker.drain()
        assert scanner.input == []
        with Session(c.app.state.engine) as db:
            assert db.get(BusinessMediaProcessing, media_id) is None

    def uncertain(*_args, **_kwargs):
        raise OSError("Private details never surface")

    monkeypatch.setattr(media_worker.PrivatePngStore, "put", uncertain)
    assert worker.drain()["failed"] == 1
    assert not worker.drain() and list(stores[1].iterdir()) == []
    with Session(c.app.state.engine) as db:
        row = db.get(BusinessMediaProcessing, media_id)
        assert row is not None and row.state == "failed" and row.failure_reason == "storage_uncertain"
        assert row.charged_bytes == media_worker.MAX_PREVIEW_BYTES and row.artifact_sha256 is None


def test_interrupted_finalization_reserves_private_bytes_without_reclaim_or_publication(
    schedule_client: TestClient, stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    media_id = received(c, owner)
    engine = c.app.state.engine
    scanner = FixtureScanner()
    tenant = UUID(owner["X-Tenant-ID"])
    worker = media_worker.MediaWorker(engine, *stores, tenant_id=tenant, scanner=scanner, decoder=FixtureDecoder())
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_REVIEW", "true")
    monkeypatch.setenv("SMARTQUEUE_MEDIA_PRIVATE_OUTPUT_DIR", str(stores[1]))

    def fail_finalization(_connection, _cursor, statement, *_):
        if statement.startswith("UPDATE business_media_processing SET"):
            assert len(list(stores[1].iterdir())) == 1  # after the private derivative write
            raise RuntimeError("Interrupted finalization in disposable test")

    event.listen(engine, "before_cursor_execute", fail_finalization)
    try:
        with pytest.raises(RuntimeError, match="Interrupted finalization"):
            worker.drain()
    finally:
        event.remove(engine, "before_cursor_execute", fail_finalization)

    with Session(engine) as db:
        row = db.get(BusinessMediaProcessing, media_id)
        assert row is not None and row.state == "processing"
        assert row.charged_bytes == media_worker.MAX_PREVIEW_BYTES
        assert row.completed_at is None and row.artifact_sha256 is None
        private_bytes = (stores[1] / row.artifact_object_id).read_bytes()
        assert private_bytes.startswith(PNG_SIGNATURE)
    restarted = media_worker.MediaWorker(engine, *stores, tenant_id=tenant, scanner=scanner, decoder=FixtureDecoder())
    assert not restarted.drain() and scanner.input == [_SOURCE, private_bytes]
    preview = c.get(f"/api/v1/business-media/{media_id}/preview", headers=owner)
    assert preview.status_code == 409 and "x-media-preview-token" not in preview.headers
    assert c.get(f"/api/v1/business-media/{media_id}/bytes", headers=owner).status_code == 404

    next_id = received(c, owner)
    assert restarted.drain() == {"ready": 1}
    with Session(engine) as db:
        stuck = db.get(BusinessMediaProcessing, media_id)
        next_row = db.get(BusinessMediaProcessing, next_id)
        assert stuck is not None and stuck.state == "processing"
        assert next_row is not None and next_row.state == "ready"


def test_cli_scanner_outage_preserves_queued_source_until_explicit_restart(
    schedule_client: TestClient, stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    media_id = received(c, owner)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_WORKER", "true")
    monkeypatch.setenv("SMARTQUEUE_MEDIA_PRIVATE_OUTPUT_DIR", str(stores[1]))
    monkeypatch.setattr(sys, "argv", ["media_worker", "--tenant-id", owner["X-Tenant-ID"]])
    healthy = FixtureScanner()

    def unexpected_database(*_args, **_kwargs):
        pytest.fail("Unready scanner must not open a worker database connection")

    # Bind without listening so the real adapter sees a refused loopback
    # connection and the reserved port cannot be reused by another listener.
    with socket(AF_INET, SOCK_STREAM) as offline, monkeypatch.context() as startup:
        offline.bind(("127.0.0.1", 0))
        startup.setenv("SMARTQUEUE_MEDIA_CLAMD_PORT", str(offline.getsockname()[1]))
        startup.setattr(media_worker, "create_engine", unexpected_database)
        assert media_worker.main() == 2
    assert "No jobs were claimed" in capsys.readouterr().out
    assert not list(stores[1].iterdir())
    with Session(c.app.state.engine) as db:
        assert db.get(BusinessMediaProcessing, media_id) is None
        media = db.get(BusinessMedia, media_id)
        assert media is not None and media.status == "quarantined"

    monkeypatch.setattr(media_worker, "ClamdScanner", lambda **_kwargs: healthy)
    monkeypatch.setattr(media_worker, "PillowRasterDecoder", FixtureDecoder)
    assert media_worker.main() == 0
    assert "1 ready, 0 rejected, 0 failed" in capsys.readouterr().out
    artifacts = list(stores[1].iterdir())
    assert len(artifacts) == 1
    assert healthy.input == [media_worker._SCANNER_PROBE, _SOURCE, artifacts[0].read_bytes()]
    with Session(c.app.state.engine) as db:
        recovered = db.get(BusinessMediaProcessing, media_id)
        assert recovered is not None and recovered.state == "ready"
    assert c.get(f"/api/v1/business-media/{media_id}/bytes", headers=owner).status_code == 404


@pytest.mark.parametrize("missing_store", [0, 1], ids=["source", "derivatives"])
def test_worker_keeps_unclaimed_uploads_after_private_storage_disconnect(
    schedule_client: TestClient, stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
    missing_store: int,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    first, queued = received(c, owner), received(c, owner)
    engine = c.app.state.engine
    tenant = UUID(owner["X-Tenant-ID"])
    scanner = FixtureScanner()
    worker = media_worker.MediaWorker(engine, *stores, tenant_id=tenant, scanner=scanner, decoder=FixtureDecoder())
    directory = stores[missing_store]
    detached = directory.with_name(directory.name + "-offline")
    finish = worker._finish

    def finish_then_disconnect(
        claim: media_worker.Claim, result: bytes | media_worker.Failure,
    ) -> media_worker.Outcome:
        outcome = finish(claim, result)
        assert outcome == "ready"
        directory.rename(detached)
        return outcome

    monkeypatch.setattr(worker, "_finish", finish_then_disconnect)
    with pytest.raises(media_worker.QuarantineError, match="directory is unavailable"):
        worker.drain(max_jobs=2)
    assert len(scanner.input) == 2
    with Session(engine) as db:
        ready = db.get(BusinessMediaProcessing, first)
        assert ready is not None and ready.state == "ready"
        assert db.get(BusinessMediaProcessing, queued) is None
        source = db.get(BusinessMedia, queued)
        assert source is not None and source.status == "quarantined"

    detached.rename(directory)
    restarted = media_worker.MediaWorker(engine, *stores, tenant_id=tenant, scanner=scanner, decoder=FixtureDecoder())
    assert restarted.drain(max_jobs=2) == {"ready": 1}
    assert len(list(stores[1].iterdir())) == 2
    assert c.get(f"/api/v1/business-media/{queued}/bytes", headers=owner).status_code == 404
