"""Test-only, synthetic ClamAV and Pillow private media rehearsal."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import re
import stat
import sys
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

FIXTURE_LIMIT = 8192
MARKER_NAME = "Winterfell.Benign.PNG.Fixture"


class FixtureError(Exception):
    pass


def require(condition, message: str) -> None:
    if not condition:
        raise FixtureError(message)


def private_directory(path: Path) -> Path:
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o700 and info.st_uid == os.getuid(),
            "The fixture directory must be private and owned by the current user.")
    return path


def fixture_root(path: Path) -> Path:
    require(path.is_absolute() and path.parent == Path("/tmp")
            and re.fullmatch(r"wf-scan\.[A-Za-z0-9_-]{6,40}",path.name),
            "Use an owned /tmp/wf-scan.* directory for this disposable fixture.")
    return private_directory(path)


def scanner_port(action: str) -> int | None:
    value = os.environ.get("WINTERFELL_LOCAL_SCANNER_PORT")
    if action == "prepare":
        require(value is None,"Fixture preparation must not receive a scanner port.")
        return None
    require(value is not None and re.fullmatch(r"[0-9]{5}",value) and 32768 <= int(value) <= 65535,
            "The test scanner must have an explicit disposable loopback port.")
    return int(value)


def write_new(path: Path, data: bytes) -> None:
    with os.fdopen(os.open(path,os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,0o600),"wb") as file:
        file.write(data)


def png(color: tuple[int,int,int,int]) -> bytes:
    from PIL import Image, PngImagePlugin

    metadata = PngImagePlugin.PngInfo()
    metadata.add_text("fixture","synthetic metadata removed by private preview")
    buf = BytesIO()
    with Image.new("RGBA",(12,8),color=color) as image:
        image.save(buf,format="PNG",pnginfo=metadata)
    return buf.getvalue()


def benign_images() -> tuple[bytes,bytes]:
    return png((34,92,164,255)), png((180,102,28,255))


def oversize_for_local_scanner() -> bytes:
    """Ordinary PNG just above the fixture daemon's configured 64 KiB stream limit."""
    from PIL import Image

    buf = BytesIO()
    pixels = random.Random(4205).randbytes(160 * 160 * 3)
    with Image.frombytes("RGB",(160,160),pixels) as image:
        image.save(buf,format="PNG",compress_level=0)
    data = buf.getvalue()
    require(65536 < len(data) < 100000,"Unexpected generated stream-limit fixture size.")
    return data


def prepare(root: Path) -> dict:
    db = private_directory(root / "db")
    require(not any(db.iterdir()),"The synthetic signature database directory must be empty.")
    clean, marked = benign_images()
    require(clean != marked,"Synthetic PNG fixtures must differ.")
    # This user-defined signature matches exactly one harmless, generated PNG.
    signature = f"{hashlib.sha256(marked).hexdigest()}:{len(marked)}:{MARKER_NAME}\n".encode("ascii")
    write_new(root/"clean.png",clean)
    write_new(root/"marked.png",marked)
    write_new(db/"synthetic-marker.hsb",signature)
    return {"prepared_benign_pngs":2,"exact_synthetic_signatures":1}


class FixtureQuota:
    def __init__(self) -> None:
        self.committed = 0

    @contextmanager
    def reserve(self, upper_bound: int):
        require(0 < upper_bound <= FIXTURE_LIMIT,"Unexpected fixture quota bound.")
        self.committed = 0
        yield self
        require(0 < self.committed <= upper_bound,"Fixture staging did not commit bounded input.")

    def commit(self, actual_bytes: int) -> None:
        self.committed = actual_bytes


class ObservedScanner:
    def __init__(self, scanner) -> None:
        self.scanner = scanner
        self.calls: list[tuple[str,object]] = []

    def scan(self, data: bytes):
        verdict = self.scanner.scan(data)
        self.calls.append((hashlib.sha256(data).hexdigest(),verdict))
        return verdict


class ObservedDecoder:
    def __init__(self, decoder) -> None:
        self.decoder = decoder
        self.calls = 0

    def decode(self, data: bytes, **limits):
        self.calls += 1
        return self.decoder.decode(data,**limits)


def smoke(root: Path, port: int, *, outage: bool = False) -> dict:
    from PIL import Image
    from app.media_clamd import ClamdScanner
    from app.media_pillow import PillowRasterDecoder
    from app.media_processing import MalwareDetected, ProcessingError, ScannerUnavailable, ScanVerdict, private_preview
    from app.media_quarantine import MediaQuarantine

    scanner = ClamdScanner(port=port,timeout_seconds=2.0)
    clean, marked = benign_images()
    with TemporaryDirectory(prefix="private-media-",dir=root) as temporary:
        store = MediaQuarantine(Path(temporary),FixtureQuota(),max_bytes=FIXTURE_LIMIT)

        def process(source: bytes, denied: type[ProcessingError] | None = None):
            observed = ObservedScanner(scanner)
            decoder = ObservedDecoder(PillowRasterDecoder())
            item = store.put(BytesIO(source))
            try:
                result = private_preview(store,item,scanner=observed,decoder=decoder,
                                         expected_sha256=hashlib.sha256(source).hexdigest())
            except ProcessingError as error:
                require(denied is not None and isinstance(error,denied),"Private preview rejected with unexpected state.")
                return None,observed.calls,decoder.calls
            require(denied is None,"Private preview was returned for an ineligible fixture.")
            return result,observed.calls,decoder.calls

        if outage:
            require(scanner.scan(clean) is ScanVerdict.UNKNOWN,"Unavailable scanner did not fail closed.")
            preview, scans, decodes = process(clean,ScannerUnavailable)
            require(preview is None and scans == [(hashlib.sha256(clean).hexdigest(),ScanVerdict.UNKNOWN)]
                    and decodes == 0,"Unavailable scanner allowed private preview processing.")
            return {"scanner_unavailable":True,"preview_returned":False}

        require(scanner.scan(clean) is ScanVerdict.CLEAN,"Clean synthetic PNG was not accepted by local scanner.")
        require(scanner.scan(marked) is ScanVerdict.INFECTED,"Exact harmless synthetic signature was not detected.")
        require(scanner.scan(oversize_for_local_scanner()) is ScanVerdict.UNKNOWN,
                "Configured scanner stream limit did not fail closed.")
        preview, scans, decodes = process(clean)
        require(isinstance(preview,bytes) and preview != clean and decodes == 1
                and scans == [(hashlib.sha256(clean).hexdigest(),ScanVerdict.CLEAN),
                              (hashlib.sha256(preview).hexdigest(),ScanVerdict.CLEAN)],
                "Both exact source and fresh derivative must pass the real scanner.")
        with Image.open(BytesIO(preview),formats=["PNG"]) as derivative:
            derivative.load()
            require(derivative.size == (12,8) and derivative.mode == "RGBA"
                    and derivative.getpixel((0,0)) == (34,92,164,255) and not derivative.info,
                    "Private derivative did not preserve only the expected raster.")

        blocked, scan_marked, decode_marked = process(marked,MalwareDetected)
        require(blocked is None and scan_marked == [(hashlib.sha256(marked).hexdigest(),ScanVerdict.INFECTED)]
                and decode_marked == 0,"Marked source reached the private decoder or produced a preview.")

        malformed = clean[:-12]  # Valid PNG signature, but no IEND chunk.
        require(scanner.scan(malformed) is ScanVerdict.CLEAN,"Malformed test input did not reach the decoder gate.")
        invalid, scan_malformed, decode_malformed = process(malformed,ProcessingError)
        require(invalid is None and scan_malformed == [(hashlib.sha256(malformed).hexdigest(),ScanVerdict.CLEAN)]
                and decode_malformed == 1,"Malformed image returned a private preview.")
    return {"clean_accepted":True,"synthetic_signature_detected":True,"stream_limit_failed_closed":True,
            "source_and_derivative_rescanned":True,"marked_preview_denied":True,"malformed_preview_denied":True}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=("prepare","scan","outage"))
    parser.add_argument("directory",type=Path)
    args = parser.parse_args()
    try:
        require(os.environ.get("SMARTQUEUE_ENV") == "test"
                and os.environ.get("WINTERFELL_LOCAL_SCANNER_FIXTURE") == "1",
                "Synthetic media fixture requires test mode and explicit opt-in.")
        root = fixture_root(args.directory)
        port = scanner_port(args.action)
        sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
        result = prepare(root) if port is None else smoke(root,port,outage=args.action == "outage")
        print(json.dumps(result))
        return 0
    except Exception as error:
        reason = str(error) if isinstance(error,FixtureError) else type(error).__name__
        print(f"Synthetic media fixture could not complete: {reason}",file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
