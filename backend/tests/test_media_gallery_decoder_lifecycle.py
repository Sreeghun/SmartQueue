"""Exercise the opt-in gallery lifecycle with real decoding and synthetic ClamD peers."""
import os
from io import BytesIO
from pathlib import Path
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

from app.media_clamd import ClamdScanner
from app.media_pillow import PillowRasterDecoder
from app.media_processing import PNG_SIGNATURE, ScanVerdict
from app.media_worker import MediaWorker

from test_media_cover import _approved
from test_media_gallery import _OWNER, _gallery, _payload
from test_media_gallery import gallery_stores as gallery_fixture
from test_media_review import _path
from test_media_review import review_stores as review_fixture
from test_media_review import stores as stores_fixture
from test_media_worker_adapters import fake_scanner
from test_schedule_api import schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
gallery_stores = gallery_fixture
review_stores = review_fixture
stores = stores_fixture


@pytest.fixture
def loopback_client(request: pytest.FixtureRequest) -> TestClient:
    raw = os.environ.get("TEST_DATABASE_URL")
    if not raw:
        pytest.skip("Requires a migrated disposable loopback PostgreSQL test database.")
    url = make_url(raw)
    assert url.drivername == "postgresql+psycopg" and url.host in {"127.0.0.1", "::1"}
    assert url.database == "smartqueue_test"
    return request.getfixturevalue("schedule_client")


def test_owner_gallery_serves_only_the_reviewed_sanitized_png_and_honors_withdrawal(
    loopback_client: TestClient, gallery_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    pillow = pytest.importorskip("PIL.Image")
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_WITHDRAWAL", "true")
    c = loopback_client
    owner, _ = setup(c)
    outsider, _ = setup(c)
    manager = _member(c, owner, "manager")
    public = _gallery(c, owner)
    buffer = BytesIO()
    marker = b"Synthetic camera metadata, not publication data"
    with pillow.new("RGB", (6, 4), (20, 80, 140)) as image:
        exif = image.getexif()
        exif[270] = marker.decode("ascii")
        image.save(buffer, format="JPEG", exif=exif.tobytes())
    source = buffer.getvalue()
    assert marker in source

    uploaded = c.post("/api/v1/business-media?purpose=gallery",
                      headers=owner | {"Content-Type": "image/jpeg"}, content=source)
    assert uploaded.status_code == 201, uploaded.text
    media = UUID(uploaded.json()["id"])
    listing = f"/api/v1/businesses/{owner['X-Tenant-ID']}/test-gallery"
    assert c.put(_OWNER, headers=owner, json=_payload(media)).status_code == 409
    assert c.get(listing).json() == []

    # These two benign peers assert transport only; neither is a malware engine.
    with (fake_scanner(b"stream: OK\x00") as (source_port, original_packets),
          fake_scanner(b"stream: OK\x00") as (derivative_port, derivative_packets)):
        ports = iter((source_port, derivative_port))

        class SyntheticProtocolScanner:
            def scan(self, data: bytes) -> ScanVerdict:
                return ClamdScanner(port=next(ports)).scan(data)

        worker = MediaWorker(c.app.state.engine, *gallery_stores, tenant_id=UUID(owner["X-Tenant-ID"]),
                             scanner=SyntheticProtocolScanner(), decoder=PillowRasterDecoder())
        assert worker.drain() == {"ready": 1}
    assert original_packets == [source]
    png, = derivative_packets
    assert png.startswith(PNG_SIGNATURE) and marker not in png and png != source
    with pillow.open(BytesIO(png)) as decoded:
        assert decoded.size == (6, 4) and decoded.format == "PNG" and decoded.info == {}
        decoded.load()

    assert c.get(_path(media) + "/preview", headers=outsider).status_code == 404
    assert _approved(c, manager, media) == png
    assert c.get(f"{public}/{media}").status_code == 404
    assert c.put(_OWNER, headers=manager, json=_payload(media)).status_code == 403
    assert c.put(_OWNER, headers=owner, json=_payload(media)).status_code == 200
    assert c.get(listing).json() == [{"media_id": str(media)}]
    for route in (public, listing):
        served = c.get(f"{route}/{media}")
        assert served.status_code == 200 and served.content == png
        assert served.headers["Content-Type"] == "image/png"
        assert served.headers["Cache-Control"] == "no-store"
        assert served.headers["X-Content-Type-Options"] == "nosniff"

    withdrawn = c.post(_path(media) + "/withdraw", headers=owner, json={"confirmed": True})
    assert withdrawn.status_code == 200, withdrawn.text
    assert c.get(listing).json() == []
    assert c.get(f"{listing}/{media}").status_code == 404
    assert c.get(f"{public}/{media}").status_code == 404
    assert c.get(_path(media) + "/preview", headers=owner).status_code == 404
    assert png in [path.read_bytes() for path in gallery_stores[1].iterdir()]
