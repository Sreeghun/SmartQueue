"""Scanner and decoder doubles exercise the gate, not malware detection."""

import struct
import zlib
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import replace
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace

import pytest

import app.media_clamd as clamd
import app.media_processing as processing
from app.media_processing import ProcessingError, Raster, ScanVerdict, private_preview
from app.media_quarantine import MediaQuarantine, QuarantinedMedia, QuotaReservation

SOURCE = b"\xff\xd8\xffsynthetic JPEG bytes with private metadata"
PIXEL = b"\x19\x2c\x3a\xff"
RASTER = Raster("jpeg", 1, 1, PIXEL)


class Charge:
    def commit(self, actual_bytes: int) -> None:
        assert actual_bytes == len(SOURCE)


class FixtureQuota:
    @contextmanager
    def reserve(self, upper_bound: int) -> Iterator[QuotaReservation]:
        assert upper_bound >= len(SOURCE)
        yield Charge()


class FakeScanner:
    def __init__(self, *verdicts: ScanVerdict) -> None:
        self.inputs: list[bytes] = []
        self.verdicts = iter(verdicts)

    def scan(self, data: bytes) -> ScanVerdict:
        self.inputs.append(data)
        return next(self.verdicts)


class FakeDecoder:
    def __init__(self, raster: Raster = RASTER) -> None:
        self.inputs: list[bytes] = []
        self.raster = raster

    def decode(self, data: bytes, *, max_axis: int, max_pixels: int) -> Raster:
        assert (max_axis, max_pixels) == (processing.MAX_AXIS, processing.MAX_PIXELS)
        self.inputs.append(data)
        return self.raster


@pytest.fixture
def staged(tmp_path: Path) -> tuple[Path, MediaQuarantine, QuarantinedMedia]:
    root = tmp_path / "private-media"
    root.mkdir(mode=0o700)
    store = MediaQuarantine(root, FixtureQuota())
    return root, store, store.put(BytesIO(SOURCE))


def test_preview_scans_exact_source_and_fresh_output(staged: tuple[Path, MediaQuarantine, QuarantinedMedia]) -> None:
    root, store, item = staged
    scanner = FakeScanner(ScanVerdict.CLEAN, ScanVerdict.CLEAN)
    decoder = FakeDecoder()
    output = private_preview(store, item, scanner=scanner, decoder=decoder)

    assert decoder.inputs == [SOURCE]
    assert scanner.inputs == [SOURCE, output]
    assert (root / item.object_id).read_bytes() == SOURCE
    assert output.startswith(processing.PNG_SIGNATURE)
    offset = len(processing.PNG_SIGNATURE)
    chunks: list[tuple[bytes, bytes]] = []
    while offset < len(output):
        length, kind = struct.unpack_from(">I4s", output, offset)
        data = output[offset + 8:offset + 8 + length]
        crc = struct.unpack_from(">I", output, offset + 8 + length)[0]
        assert crc == zlib.crc32(kind + data)
        chunks.append((kind, data))
        offset += 12 + length
    assert [kind for kind, _ in chunks] == [b"IHDR", b"IDAT", b"IEND"]
    assert struct.unpack(">IIBBBBB", chunks[0][1]) == (1, 1, 8, 6, 0, 0, 0)
    assert zlib.decompress(chunks[1][1]) == b"\x00" + PIXEL
    assert b"private metadata" not in output


@pytest.mark.parametrize("bad_verdict", [ScanVerdict.INFECTED, ScanVerdict.UNKNOWN])
def test_rejected_source_never_reaches_decoder(
    staged: tuple[Path, MediaQuarantine, QuarantinedMedia], bad_verdict: ScanVerdict,
) -> None:
    _, store, item = staged
    scanner = FakeScanner(bad_verdict)
    decoder = FakeDecoder()
    with pytest.raises(ProcessingError, match="did not pass"):
        private_preview(store, item, scanner=scanner, decoder=decoder)
    assert scanner.inputs == [SOURCE]
    assert decoder.inputs == []


def test_sanitized_output_must_also_pass_scanning(staged: tuple[Path, MediaQuarantine, QuarantinedMedia]) -> None:
    _, store, item = staged
    scanner = FakeScanner(ScanVerdict.CLEAN, ScanVerdict.UNKNOWN)
    with pytest.raises(ProcessingError, match="did not pass"):
        private_preview(store, item, scanner=scanner, decoder=FakeDecoder())
    assert len(scanner.inputs) == 2


@pytest.mark.parametrize("interrupted_scan", [0, 1], ids=["source", "derivative"])
@pytest.mark.parametrize("outage", ["connection", "timeout"])
def test_real_scanner_adapter_outage_requires_fresh_private_scans(
    staged: tuple[Path, MediaQuarantine, QuarantinedMedia],
    monkeypatch: pytest.MonkeyPatch,
    interrupted_scan: int,
    outage: str,
) -> None:
    root, store, item = staged
    original = root / item.object_id
    previous_bytes = original.read_bytes()

    class SyntheticPeer:
        def __init__(self, failure: str | None) -> None:
            self.failure = failure
            self.sent: list[bytes] = []
            self.closed = False

        def __enter__(self) -> "SyntheticPeer":
            return self

        def __exit__(self, *_args: object) -> None:
            self.closed = True

        def settimeout(self, delay: float) -> None:
            assert 0 < delay <= 1

        def connect(self, address: tuple[str, int]) -> None:
            assert address == ("127.0.0.1", 3310)
            if self.failure == "connection":
                raise ConnectionRefusedError("private connection detail")

        def sendall(self, data: bytes) -> None:
            self.sent.append(data)

        def recv(self, _limit: int) -> bytes:
            if self.failure == "timeout":
                raise TimeoutError("private timeout detail")
            return b"stream: OK\x00"

    sockets: list[SyntheticPeer] = []

    def socket_factory(*_args: object) -> SyntheticPeer:
        peer = SyntheticPeer(outage if len(sockets) == interrupted_scan else None)
        sockets.append(peer)
        return peer

    # Replace this adapter's socket module only. No sockets or external scanner
    # are opened; real adapter control flow classifies the synthetic outage.
    monkeypatch.setattr(clamd, "socket", SimpleNamespace(AF_INET=2, SOCK_STREAM=1, socket=socket_factory))
    scanner, decoder = clamd.ClamdScanner(timeout_seconds=1), FakeDecoder()
    with pytest.raises(processing.ScannerUnavailable, match="did not pass") as failure:
        private_preview(store, item, scanner=scanner, decoder=decoder)
    assert "private" not in str(failure.value)
    assert len(sockets) == interrupted_scan + 1
    assert all(peer.closed for peer in sockets)
    assert decoder.inputs == ([] if interrupted_scan == 0 else [SOURCE])
    assert list(root.iterdir()) == [original]
    assert original.read_bytes() == previous_bytes

    # This is an explicit fresh processing attempt over untouched quarantine,
    # not automatic re-claim of a failed database job or permission to serve.
    prior_connections = len(sockets)
    retry_decoder = FakeDecoder()
    preview = private_preview(store, item, scanner=scanner, decoder=retry_decoder)
    assert retry_decoder.inputs == [SOURCE]
    assert len(sockets) == prior_connections + 2
    source_peer, derivative_peer = sockets[-2:]
    assert source_peer.sent[1][4:] == SOURCE
    assert derivative_peer.sent[1][4:] == preview
    assert source_peer.closed and derivative_peer.closed
    assert preview.startswith(processing.PNG_SIGNATURE)
    assert list(root.iterdir()) == [original]
    assert original.read_bytes() == previous_bytes


@pytest.mark.parametrize("raster", [
    replace(RASTER, width=0),
    replace(RASTER, width=processing.MAX_AXIS + 1),
    replace(RASTER, width=processing.MAX_AXIS, height=processing.MAX_AXIS),
    replace(RASTER, rgba=b""),
    replace(RASTER, format="png"),
])
def test_invalid_decoder_result_stops_before_output_scan(
    staged: tuple[Path, MediaQuarantine, QuarantinedMedia], raster: Raster,
) -> None:
    _, store, item = staged
    scanner = FakeScanner(ScanVerdict.CLEAN)
    with pytest.raises(ProcessingError, match="eligible raster"):
        private_preview(store, item, scanner=scanner, decoder=FakeDecoder(raster))
    assert scanner.inputs == [SOURCE]


def test_bad_handle_wrong_signature_and_changed_size_are_never_scanned(
    staged: tuple[Path, MediaQuarantine, QuarantinedMedia],
) -> None:
    root, store, item = staged
    scanner = FakeScanner()
    decoder = FakeDecoder()
    for handle in (replace(item, object_id="../outside"), replace(item, alleged_format="png")):
        with pytest.raises(ProcessingError):
            private_preview(store, handle, scanner=scanner, decoder=decoder)
    (root / item.object_id).write_bytes(SOURCE + b"x")
    with pytest.raises(ProcessingError):
        private_preview(store, item, scanner=scanner, decoder=decoder)
    assert scanner.inputs == decoder.inputs == []


def test_hard_link_is_rejected_before_scan(staged: tuple[Path, MediaQuarantine, QuarantinedMedia]) -> None:
    root, store, item = staged
    (root / "extra-link").hardlink_to(root / item.object_id)
    scanner = FakeScanner()
    with pytest.raises(ProcessingError, match="unavailable"):
        private_preview(store, item, scanner=scanner, decoder=FakeDecoder())
    assert scanner.inputs == []


def test_output_bound_is_enforced_and_scan_is_not_attempted(
    staged: tuple[Path, MediaQuarantine, QuarantinedMedia], monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, store, item = staged
    monkeypatch.setattr(processing, "MAX_PREVIEW_BYTES", 57)
    scanner = FakeScanner(ScanVerdict.CLEAN)
    with pytest.raises(ProcessingError, match="preview limit"):
        private_preview(store, item, scanner=scanner, decoder=FakeDecoder())
    assert scanner.inputs == [SOURCE]


def test_dependency_exception_does_not_leak_diagnostics(
    staged: tuple[Path, MediaQuarantine, QuarantinedMedia],
) -> None:
    _, store, item = staged

    class UnavailableScanner:
        def scan(self, data: bytes) -> ScanVerdict:
            raise RuntimeError("private adapter diagnostics")

    with pytest.raises(ProcessingError, match="dependency did not complete") as failure:
        private_preview(store, item, scanner=UnavailableScanner(), decoder=FakeDecoder())
    assert "private adapter" not in str(failure.value)
    assert failure.value.__suppress_context__


@pytest.mark.parametrize("missing", ["O_NOFOLLOW", "O_NONBLOCK"])
def test_anchored_read_requires_both_flags(missing: str, monkeypatch: pytest.MonkeyPatch) -> None:

    flags = {"O_RDONLY": 0, "O_NOFOLLOW": 1, "O_NONBLOCK": 2, "close": lambda fd: None}
    del flags[missing]
    monkeypatch.setattr(processing, "os", SimpleNamespace(**flags))
    # A missing protection must reject before even accessing the private path.
    store = SimpleNamespace(_open_directory=lambda: 7)
    with pytest.raises(ProcessingError, match="Safe anchored private file open is unavailable"):
        processing._read_private(store, QuarantinedMedia("a" * 48, "png", 1))
