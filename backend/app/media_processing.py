"""Private, fail-closed processing for bounded quarantined business images.

Adapters must scan and decode locally, under separate low-privilege worker
identities, with enforced time/memory limits. No production adapters, route,
job, or publishing/storage operation is enabled by this module.
"""

from __future__ import annotations

import hmac
import os
import re
import stat
import struct
import zlib
from dataclasses import dataclass
from enum import Enum, auto
from hashlib import sha256
from typing import Literal, Protocol

from .media_quarantine import MAX_BYTES, MediaQuarantine, QuarantineError, QuarantinedMedia

ImageFormat = Literal["jpeg", "png"]
MAX_AXIS = 2048
MAX_PIXELS = 2_000_000
MAX_PREVIEW_BYTES = 4 * 1024 * 1024
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
_REPARSE = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)


class ProcessingError(ValueError):
    """No preview is available; leave the source quarantined."""


class SourceIntegrityError(ProcessingError):
    """A stored source no longer matches its reserved metadata."""


class MalwareDetected(ProcessingError):
    """A scanner explicitly reported an infection."""


class ScannerUnavailable(ProcessingError):
    """The scanner could not deliver a conclusive verdict."""


class ScanVerdict(Enum):
    CLEAN = auto()
    INFECTED = auto()
    UNKNOWN = auto()


class MalwareScanner(Protocol):
    def scan(self, data: bytes) -> ScanVerdict:
        """Scan these exact bytes; return UNKNOWN on any incomplete scan."""


@dataclass(frozen=True)
class Raster:
    format: ImageFormat
    width: int
    height: int
    rgba: bytes


class RasterDecoder(Protocol):
    def decode(self, data: bytes, *, max_axis: int, max_pixels: int) -> Raster:
        """Decode one static JPEG/PNG into RGBA after checking limits.

        Bound memory, decoder runtime and output independently before decoding.
        Reject invalid/truncated images and animated or multi-frame files.
        Never permit network, delegates, filenames, or alternate formats.
        """


def _plain_file(info: os.stat_result) -> bool:
    return (
        stat.S_ISREG(info.st_mode)
        and info.st_nlink == 1
        and not getattr(info, "st_file_attributes", 0) & _REPARSE
    )


def _read_private(store: MediaQuarantine, item: QuarantinedMedia, *, ceiling: int = MAX_BYTES) -> bytes:
    """Read one bounded snapshot; never give scanners or decoders a file path."""
    # The object handle must come from a trusted job/record, not a tenant request.
    if not re.fullmatch(r"[a-f0-9]{48}", item.object_id) or not 0 < item.byte_count <= ceiling:
        raise ProcessingError("Invalid quarantine object handle.")
    directory = store._open_directory()
    try:
        flags = os.O_RDONLY | getattr(os, "O_BINARY", 0)
        if directory is not None:
            nofollow = getattr(os, "O_NOFOLLOW", 0)
            nonblock = getattr(os, "O_NONBLOCK", 0)
            if not nofollow or not nonblock:
                raise ProcessingError("Safe anchored private file open is unavailable.")
            flags |= nofollow | nonblock
        file = store._root / item.object_id
        before = file.lstat() if directory is None else os.stat(
            item.object_id, dir_fd=directory, follow_symlinks=False,
        )
        if not _plain_file(before) or before.st_size != item.byte_count:
            raise ProcessingError("The quarantined object is unavailable.")
        if directory is not None:
            descriptor = os.open(item.object_id, flags, dir_fd=directory)
        else:
            descriptor = os.open(file, flags)
        with os.fdopen(descriptor, "rb") as source:
            opened = os.fstat(source.fileno())
            if (not _plain_file(opened) or opened.st_size != item.byte_count
                    or not os.path.samestat(before, opened)):
                raise ProcessingError("The quarantined object changed.")
            snapshot = source.read(item.byte_count + 1)
            after = os.fstat(source.fileno())
            if (len(snapshot) != item.byte_count or not _plain_file(after)
                    or (opened.st_size, opened.st_mtime_ns, opened.st_ctime_ns)
                    != (after.st_size, after.st_mtime_ns, after.st_ctime_ns)):
                raise ProcessingError("The quarantined object changed.")
        store._assert_root()
        return snapshot
    finally:
        if directory is not None:
            os.close(directory)


def _require_clean(scanner: MalwareScanner, data: bytes) -> None:
    try:
        verdict = scanner.scan(data)
    except Exception:
        raise ScannerUnavailable("A media processing dependency did not complete.") from None
    if verdict is ScanVerdict.INFECTED:
        raise MalwareDetected("The image did not pass malware scanning.")
    if verdict is not ScanVerdict.CLEAN:
        raise ScannerUnavailable("The image did not pass malware scanning.")


def _chunk(kind: bytes, data: bytes) -> bytes:
    payload = kind + data
    return struct.pack(">I", len(data)) + payload + struct.pack(">I", zlib.crc32(payload))


def _encode_png(raster: Raster, expected: ImageFormat) -> bytes:
    width, height = raster.width, raster.height
    if (raster.format != expected or type(width) is not int or type(height) is not int
            or not (1 <= width <= MAX_AXIS and 1 <= height <= MAX_AXIS)
            or width * height > MAX_PIXELS or type(raster.rgba) is not bytes
            or len(raster.rgba) != width * height * 4):
        raise ProcessingError("The image did not decode to an eligible raster.")
    row_size = width * 4
    compressor = zlib.compressobj()
    compressed = bytearray()
    for offset in range(0, len(raster.rgba), row_size):
        compressed.extend(compressor.compress(b"\x00" + raster.rgba[offset:offset + row_size]))
        if len(compressed) > MAX_PREVIEW_BYTES:
            raise ProcessingError("The sanitized image exceeds the preview limit.")
    compressed.extend(compressor.flush())
    # Fresh encoding includes only IHDR, IDAT, and IEND, never source metadata.
    if len(compressed) + 57 > MAX_PREVIEW_BYTES:
        raise ProcessingError("The sanitized image exceeds the preview limit.")
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return PNG_SIGNATURE + _chunk(b"IHDR", header) + _chunk(b"IDAT", bytes(compressed)) + _chunk(b"IEND", b"")


def private_preview(
    store: MediaQuarantine, item: QuarantinedMedia, *, scanner: MalwareScanner, decoder: RasterDecoder,
    expected_sha256: str | None = None,
) -> bytes:
    """Return fresh, scanned PNG bytes to a trusted private worker, or nothing.

    A calling worker is responsible for trusted job provenance, media ownership,
    isolation, scan policy/version and review. A successful call does not grant
    permission to serve the original or publish a gallery image.
    """
    try:
        try:
            source = _read_private(store, item)
        except (ProcessingError, OSError, QuarantineError) as error:
            if isinstance(error, ProcessingError):
                raise SourceIntegrityError(str(error)) from None
            raise SourceIntegrityError("The quarantined image could not be processed.") from None
        if expected_sha256 is not None and (
            not re.fullmatch(r"[a-f0-9]{64}", expected_sha256)
            or not hmac.compare_digest(sha256(source).hexdigest(), expected_sha256)
        ):
            raise SourceIntegrityError("The quarantined image no longer matches its recorded digest.")
        if not ((item.alleged_format == "png" and source.startswith(PNG_SIGNATURE))
                or (item.alleged_format == "jpeg" and source.startswith(b"\xff\xd8\xff"))):
            raise ProcessingError("The file does not match its quarantine signature.")
        _require_clean(scanner, source)
        raster = decoder.decode(source, max_axis=MAX_AXIS, max_pixels=MAX_PIXELS)
        sanitized = _encode_png(raster, item.alleged_format)
        _require_clean(scanner, sanitized)
        return sanitized
    except ProcessingError:
        raise
    except (OSError, QuarantineError):
        raise ProcessingError("The quarantined image could not be processed.") from None
    except Exception:
        # Adapter errors may contain paths, secrets, or untrusted diagnostics.
        raise ProcessingError("A media processing dependency did not complete.") from None
