"""Exercise the opt-in gallery lifecycle with real decoding and synthetic ClamD peers."""
import os
import subprocess
import tempfile
from io import BytesIO
from pathlib import Path
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

from app.media_clamd import ClamdScanner
from app.media_pillow import PillowRasterDecoder
from app.media_processing import PNG_SIGNATURE, Raster, ScanVerdict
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


_MARKER = b"Synthetic camera metadata, not publication data"
_SPLIT_PIL = """
import resource
import sys
from io import BytesIO
from PIL import Image
from app.media_pillow import PillowRasterDecoder

resource.setrlimit(resource.RLIMIT_FSIZE, (4096, 4096))
mode = sys.argv[1]
if mode == "source":
    with Image.new("RGB", (6, 4), (20, 80, 140)) as image:
        exif = image.getexif()
        exif[270] = sys.argv[2]
        image.save(sys.stdout.buffer, format="JPEG", exif=exif.tobytes())
elif mode == "decode":
    raster = PillowRasterDecoder().decode(
        sys.stdin.buffer.read(4097), max_axis=int(sys.argv[2]), max_pixels=int(sys.argv[3]),
    )
    assert (raster.format, raster.width, raster.height) == ("jpeg", 6, 4)
    sys.stdout.buffer.write(raster.rgba)
elif mode == "inspect":
    with Image.open(BytesIO(sys.stdin.buffer.read(4097))) as image:
        assert image.size == (6, 4) and image.format == "PNG" and image.info == {}
        image.load()
else:
    raise AssertionError("Unknown smoke operation")
"""


class _SplitSyntheticDecoder:
    """Optional test transport only; actual Pillow runs in its own interpreter."""

    def __init__(self, python: str) -> None:
        assert Path(python).is_absolute()
        self._python = python

    def run(self, mode: str, *args: str, data: bytes = b"") -> bytes:
        assert len(data) <= 4096  # Only the tiny local synthetic image is supported.
        with tempfile.TemporaryFile() as stdout:
            subprocess.run(
                [self._python, "-B", "-E", "-c", _SPLIT_PIL, mode, *args],
                input=data, stdout=stdout, check=True, timeout=10,
                cwd=Path(__file__).resolve().parents[1],
                env={k: os.environ[k] for k in ("PATH",) if k in os.environ},
            )
            stdout.seek(0)
            output = stdout.read(4097)
        assert len(output) <= 4096
        return output

    def decode(self, data: bytes, *, max_axis: int, max_pixels: int) -> Raster:
        pixels = self.run("decode", str(max_axis), str(max_pixels), data=data)
        assert len(pixels) == 6 * 4 * 4
        return Raster("jpeg", 6, 4, pixels)


def _process_synthetic_jpeg(
    c: TestClient, owner: dict[str, str], gallery_stores: tuple[Path, Path],
    split: _SplitSyntheticDecoder | None, source: bytes,
) -> bytes:
    # These two benign peers assert transport only; neither is a malware engine.
    with (fake_scanner(b"stream: OK\x00") as (source_port, original_packets),
          fake_scanner(b"stream: OK\x00") as (derivative_port, derivative_packets)):
        ports = iter((source_port, derivative_port))

        class SyntheticProtocolScanner:
            def scan(self, data: bytes) -> ScanVerdict:
                return ClamdScanner(port=next(ports)).scan(data)

        worker = MediaWorker(c.app.state.engine, *gallery_stores, tenant_id=UUID(owner["X-Tenant-ID"]),
                             scanner=SyntheticProtocolScanner(), decoder=split if split is not None else PillowRasterDecoder())
        assert worker.drain() == {"ready": 1}
    assert original_packets == [source]
    png, = derivative_packets
    return png


def test_owner_gallery_serves_only_the_reviewed_sanitized_png_and_honors_withdrawal(
    loopback_client: TestClient, gallery_stores: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch,
) -> None:
    split_python = os.environ.get("SMARTQUEUE_TEST_GALLERY_PILLOW_PYTHON")
    split = _SplitSyntheticDecoder(split_python) if split_python else None
    pillow = pytest.importorskip("PIL.Image") if split is None else None
    monkeypatch.setenv("SMARTQUEUE_ENABLE_TEST_MEDIA_WITHDRAWAL", "true")
    c = loopback_client
    owner, _ = setup(c)
    outsider, _ = setup(c)
    manager = _member(c, owner, "manager")
    public = _gallery(c, owner)
    if split is not None:
        source = split.run("source", _MARKER.decode("ascii"))
    else:
        assert pillow is not None
        buffer = BytesIO()
        with pillow.new("RGB", (6, 4), (20, 80, 140)) as image:
            exif = image.getexif()
            exif[270] = _MARKER.decode("ascii")
            image.save(buffer, format="JPEG", exif=exif.tobytes())
        source = buffer.getvalue()
    assert _MARKER in source

    uploaded = c.post("/api/v1/business-media?purpose=gallery",
                      headers=owner | {"Content-Type": "image/jpeg"}, content=source)
    assert uploaded.status_code == 201, uploaded.text
    media = UUID(uploaded.json()["id"])
    listing = f"/api/v1/businesses/{owner['X-Tenant-ID']}/test-gallery"
    assert c.put(_OWNER, headers=owner, json=_payload(media)).status_code == 409
    assert c.get(listing).json() == []

    png = _process_synthetic_jpeg(c, owner, gallery_stores, split, source)
    assert png.startswith(PNG_SIGNATURE) and _MARKER not in png and png != source
    if split is not None:
        split.run("inspect", data=png)
    else:
        assert pillow is not None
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

    # A separate synthetic business goes through ordinary review and
    # publication too. Its same-origin routes must survive this withdrawal.
    neighbor = outsider
    neighbor_manager = _member(c, neighbor, "manager")
    neighbor_public = _gallery(c, neighbor)
    neighbor_upload = c.post("/api/v1/business-media?purpose=gallery",
                             headers=neighbor | {"Content-Type": "image/jpeg"}, content=source)
    assert neighbor_upload.status_code == 201, neighbor_upload.text
    neighbor_media = UUID(neighbor_upload.json()["id"])
    assert neighbor_media != media
    neighbor_png = _process_synthetic_jpeg(c, neighbor, gallery_stores, split, source)
    assert _approved(c, neighbor_manager, neighbor_media) == neighbor_png
    assert c.put(_OWNER, headers=neighbor, json=_payload(neighbor_media)).status_code == 200

    def assert_neighbor_published() -> None:
        assert c.get(neighbor_public).json() == [{"media_id": str(neighbor_media)}]
        origin = c.get(f"{neighbor_public}/{neighbor_media}")
        assert origin.status_code == 200 and origin.content == neighbor_png
        assert origin.headers["Cache-Control"] == "no-store"

    assert_neighbor_published()
    withdrawn = c.post(_path(media) + "/withdraw", headers=owner, json={"confirmed": True})
    assert withdrawn.status_code == 200, withdrawn.text
    assert c.get(listing).json() == []
    assert c.get(f"{listing}/{media}").status_code == 404
    assert c.get(f"{public}/{media}").status_code == 404
    assert c.get(_path(media) + "/preview", headers=owner).status_code == 404
    original_derivatives = {path.name: path.read_bytes() for path in gallery_stores[1].iterdir()}
    assert sorted(original_derivatives.values()) == sorted([png, neighbor_png])
    assert_neighbor_published()

    repeated = c.post("/api/v1/business-media?purpose=gallery",
                      headers=owner | {"Content-Type": "image/jpeg"}, content=source)
    assert repeated.status_code == 201, repeated.text
    replacement = UUID(repeated.json()["id"])
    assert replacement != media
    new_png = _process_synthetic_jpeg(c, owner, gallery_stores, split, source)
    assert new_png.startswith(PNG_SIGNATURE) and _MARKER not in new_png
    derivatives = {path.name: path.read_bytes() for path in gallery_stores[1].iterdir()}
    assert all(derivatives.get(name) == data for name, data in original_derivatives.items())
    new_derivatives = derivatives.keys() - original_derivatives.keys()
    assert len(new_derivatives) == 1 and derivatives[new_derivatives.pop()] == new_png

    for route in (public, listing):
        assert c.get(route).json() == []
        assert c.get(f"{route}/{media}").status_code == 404
        assert c.get(f"{route}/{replacement}").status_code == 404
    current = c.get(_OWNER, headers=owner)
    assert current.status_code == 200, current.text
    version = current.json()["version"]
    assert c.put(_OWNER, headers=owner, json=_payload(replacement, version=version)).status_code == 409
    assert _approved(c, manager, replacement) == new_png
    assert c.get(listing).json() == []
    published = c.put(_OWNER, headers=owner, json=_payload(replacement, version=version))
    assert published.status_code == 200, published.text
    for route in (public, listing):
        assert c.get(route).json() == [{"media_id": str(replacement)}]
        assert c.get(f"{route}/{media}").status_code == 404
        served = c.get(f"{route}/{replacement}")
        assert served.status_code == 200 and served.content == new_png
    assert_neighbor_published()
