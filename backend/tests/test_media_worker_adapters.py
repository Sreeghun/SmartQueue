from collections.abc import Iterator
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
from socket import AF_INET, SOCK_STREAM, socket
from struct import unpack
from threading import Thread
from typing import Any

import pytest

from app.media_clamd import ClamdScanner
from app.media_pillow import PillowRasterDecoder
from app.media_processing import ProcessingError, ScanVerdict, private_preview
from app.media_quarantine import MediaQuarantine, QuotaReservation


@contextmanager
def fake_scanner(reply: bytes) -> Iterator[tuple[int, list[bytes]]]:
    """Synthetic protocol peer. Never treat its results as a real malware scan."""
    inputs: list[bytes] = []
    failures: list[BaseException] = []
    with socket(AF_INET, SOCK_STREAM) as listener:
        listener.settimeout(5)
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        port = listener.getsockname()[1]

        def serve() -> None:
            try:
                peer, _ = listener.accept()
                with peer, peer.makefile("rb") as source:
                    peer.settimeout(2)
                    assert source.read(10) == b"zINSTREAM\x00"
                    payload = bytearray()
                    while count := unpack(">I", source.read(4))[0]:
                        assert 0 < count <= 64 * 1024
                        data = source.read(count)
                        assert len(data) == count
                        payload.extend(data)
                    inputs.append(bytes(payload))
                    if reply:
                        peer.sendall(reply)
            except BaseException as error:
                failures.append(error)

        thread = Thread(target=serve, daemon=True)
        thread.start()
        yield port, inputs
        thread.join(6)
        assert not thread.is_alive()
        assert not failures


@pytest.mark.parametrize(("reply", "expected"), [
    (b"stream: OK\x00", ScanVerdict.CLEAN),
    (b"stream: Test.Marker-1 FOUND\x00", ScanVerdict.INFECTED),
    (b"INSTREAM size limit exceeded. ERROR\x00", ScanVerdict.UNKNOWN),
    (b"stream: OK", ScanVerdict.UNKNOWN),
    (b"stream: OK\x00extra", ScanVerdict.UNKNOWN),
    (b"wrong: OK\x00", ScanVerdict.UNKNOWN),
    (b"x" * 513 + b"\x00", ScanVerdict.UNKNOWN),
    (b"", ScanVerdict.UNKNOWN),
])
def test_streams_exact_bytes_and_trusts_only_known_verdicts(reply: bytes, expected: ScanVerdict) -> None:
    synthetic = b"\x10\xff\x00\x0a" * 18000
    with fake_scanner(reply) as (port, inputs):
        assert ClamdScanner(port=port).scan(synthetic) is expected
        assert inputs == [synthetic]


def test_unreachable_scanner_fails_closed() -> None:
    with socket(AF_INET, SOCK_STREAM) as bound:
        bound.bind(("127.0.0.1", 0))
        port = bound.getsockname()[1]
        assert ClamdScanner(port=port, timeout_seconds=0.15).scan(b"test") is ScanVerdict.UNKNOWN


@pytest.fixture
def pillow() -> Any:
    return pytest.importorskip("PIL.Image")


def sample(pillow: Any, kind: str, width: int = 3, height: int = 2) -> bytes:
    buffer = BytesIO()
    with pillow.new("RGB", (width, height), color=(255, 7, 96)) as canvas:
        canvas.save(buffer, format=kind)
    return buffer.getvalue()


@pytest.mark.parametrize("kind", ["PNG", "JPEG"])
def test_real_pillow_decodes_only_eligible_single_rasters(pillow: Any, kind: str) -> None:
    decoder = PillowRasterDecoder()
    data = sample(pillow, kind)
    decoded = decoder.decode(data, max_axis=3, max_pixels=6)
    assert (decoded.format, decoded.width, decoded.height) == (kind.lower(), 3, 2)
    assert len(decoded.rgba) == 24 and decoded.rgba[3::4] == b"\xff" * 6
    with pytest.raises(ProcessingError):
        decoder.decode(data, max_axis=3, max_pixels=5)
    with pytest.raises(ProcessingError):
        decoder.decode(data[:-6], max_axis=3, max_pixels=6)


def test_png_trailing_bytes_gif_and_animation_are_rejected(pillow: Any) -> None:
    decoder = PillowRasterDecoder()
    output = BytesIO()
    with pillow.new("RGB", (2, 2), "white") as frame, pillow.new("RGB", (2, 2), "red") as next_frame:
        frame.save(output, format="PNG", save_all=True, append_images=[next_frame])
    for data in (sample(pillow, "PNG") + b"extra", sample(pillow, "GIF"), output.getvalue()):
        with pytest.raises(ProcessingError):
            decoder.decode(data, max_axis=3, max_pixels=6)


def test_missing_pillow_fails_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    def no_module(name: str) -> Any:
        raise ModuleNotFoundError(name)

    monkeypatch.setattr("app.media_pillow.import_module", no_module)
    with pytest.raises(ProcessingError, match="could not process"):
        PillowRasterDecoder().decode(b"\xff\xd8\xff\xff\xd9", max_axis=3, max_pixels=6)


class FixtureCharge:
    def commit(self, actual_bytes: int) -> None:
        assert 0 < actual_bytes < 1024


class FixtureQuota:
    @contextmanager
    def reserve(self, upper_bound: int) -> Iterator[QuotaReservation]:
        assert upper_bound >= 1024
        yield FixtureCharge()


def test_real_decoder_and_failed_scan_do_not_publish(pillow: Any, tmp_path: Path) -> None:
    # Synthetic scanner peer emits an inconclusive response, and no derivative is returned.
    store = MediaQuarantine(tmp_path, FixtureQuota())
    item = store.put(BytesIO(sample(pillow, "JPEG")))
    with fake_scanner(b"unavailable. ERROR\x00") as (port, _):
        with pytest.raises(ProcessingError, match="did not pass"):
            private_preview(store, item, scanner=ClamdScanner(port=port), decoder=PillowRasterDecoder())

def test_real_decoder_reencodes_through_both_scan_boundaries(pillow: Any, tmp_path: Path) -> None:
    jpeg = sample(pillow, "JPEG")
    store = MediaQuarantine(tmp_path, FixtureQuota())
    item = store.put(BytesIO(jpeg))
    with (fake_scanner(b"stream: OK\x00") as (source_port, source_inputs),
          fake_scanner(b"stream: OK\x00") as (preview_port, preview_inputs)):
        ports = iter((source_port, preview_port))

        class TwoSyntheticPeers:
            def scan(self, data: bytes) -> ScanVerdict:
                return ClamdScanner(port=next(ports)).scan(data)

        preview = private_preview(store, item, scanner=TwoSyntheticPeers(), decoder=PillowRasterDecoder())
        assert source_inputs == [jpeg] and preview_inputs == [preview]
        with pillow.open(BytesIO(preview)) as image:
            assert image.format == "PNG" and image.size == (3, 2) and image.info == {}
