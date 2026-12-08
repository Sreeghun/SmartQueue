"""Private write-only staging. Magic bytes are a label, not a safety check or scan."""

from __future__ import annotations

import os
import re
import secrets
import stat
from contextlib import AbstractContextManager
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO, Literal, Protocol

MAX_BYTES = 2 * 1024 * 1024
_CHUNK_BYTES = 32 * 1024
_PNG = b"\x89PNG\r\n\x1a\n"
_JPEG = b"\xff\xd8\xff"
_REPARSE = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)


class QuarantineError(ValueError):
    """Rejected input or unsafe staging configuration."""


class QuarantineQuotaExceeded(QuarantineError):
    """The quota provider cannot reserve the requested upper bound."""


class QuotaReservation(Protocol):
    def commit(self, actual_bytes: int) -> None:
        """Convert the reservation to a retained charge if the context exits normally."""


class QuarantineQuota(Protocol):
    def reserve(self, upper_bound: int) -> AbstractContextManager[QuotaReservation]:
        """Reserve before writing or raise QuarantineQuotaExceeded.

        Concurrent workers must share atomic accounting; include the entire upper
        bound until exit, retain actual bytes on successful commit, and release the
        reservation on failure. Context exit must not suppress exceptions.
        """


@dataclass(frozen=True)
class QuarantinedMedia:
    object_id: str
    alleged_format: Literal["png", "jpeg"]
    byte_count: int


def _directory_identity(root: Path) -> tuple[int, int]:
    # Check the whole configured path; an otherwise innocuous directory can have
    # a symlink or an NTFS junction higher up in its ancestry.
    for component in (*reversed(root.parents), root):
        try:
            info = component.lstat()
        except OSError as exc:
            raise QuarantineError("The quarantine directory is unavailable.") from exc
        if not stat.S_ISDIR(info.st_mode) or getattr(info, "st_file_attributes", 0) & _REPARSE:
            raise QuarantineError("The quarantine path cannot contain links or reparse points.")
    if os.name == "posix":
        effective_uid = getattr(os, "geteuid", None)
        if not callable(effective_uid) or info.st_mode & 0o077 or info.st_uid != effective_uid():
            raise QuarantineError("The quarantine directory must be private and owned by the service.")
    return info.st_dev, info.st_ino


class MediaQuarantine:
    """Store bounded untrusted bytes; never expose or publish their contents.

    Provision a dedicated local directory outside static roots with no untrusted
    writers in the directory or any ancestor. On Windows the provisioner must
    restrict directory ACL inheritance to service/operator principals; POSIX mode
    bits are not a substitute for Windows ACLs. Use a filesystem that supports
    atomic hard links. The quota provider handles retained accounting, including
    any administrative removals. A process crash can leave private staging files
    that must be reconciled by an operator, not automatically served.
    """

    _byte_ceiling = MAX_BYTES

    def __init__(self, root: Path, quota: QuarantineQuota, *, max_bytes: int = MAX_BYTES) -> None:
        if (
            not root.is_absolute() or not root.name or ".." in root.parts
            or (os.name == "nt" and (root.drive.startswith("\\\\") or any(":" in part for part in root.parts[1:])))
        ):
            raise QuarantineError("Use an absolute, dedicated local quarantine directory.")
        if isinstance(max_bytes, bool) or not isinstance(max_bytes, int) or not 1 <= max_bytes <= self._byte_ceiling:
            raise QuarantineError("Invalid quarantine size limit.")
        self._root = root
        self._identity = _directory_identity(root)
        self._quota = quota
        self._max_bytes = max_bytes

    def _assert_root(self) -> None:
        if _directory_identity(self._root) != self._identity:
            raise QuarantineError("The quarantine directory changed.")

    def _open_directory(self) -> int | None:
        self._assert_root()
        if os.name == "nt":
            return None
        directory_flag = getattr(os, "O_DIRECTORY", 0)
        nofollow_flag = getattr(os, "O_NOFOLLOW", 0)
        if not directory_flag or not nofollow_flag or not {os.open, os.link, os.unlink} <= os.supports_dir_fd:
            raise QuarantineError("This platform does not support anchored quarantine storage.")
        fd = os.open(self._root, os.O_RDONLY | directory_flag | nofollow_flag)
        info = os.fstat(fd)
        if (info.st_dev, info.st_ino) != self._identity:
            os.close(fd)
            raise QuarantineError("The quarantine directory changed.")
        return fd

    def _create(self, name: str, directory: int | None) -> int:
        self._assert_root()
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0)
        if directory is not None:
            return os.open(name, flags, 0o600, dir_fd=directory)
        return os.open(self._root / name, flags, 0o600)

    def _link(self, source: str, destination: str, directory: int | None) -> None:
        self._assert_root()
        if directory is not None:
            os.link(source, destination, src_dir_fd=directory, dst_dir_fd=directory)
        else:
            os.link(self._root / source, self._root / destination)

    def _remove(self, name: str, directory: int | None) -> None:
        if directory is not None:
            os.unlink(name, dir_fd=directory)
        else:
            self._assert_root()
            (self._root / name).unlink()

    def put(self, stream: BinaryIO, *, object_id: str | None = None) -> QuarantinedMedia:
        """Store bounded private bytes under a generated or pre-reserved worker identifier."""
        if object_id is None:
            object_id = secrets.token_hex(24)
        elif not re.fullmatch(r"[a-f0-9]{48}", object_id):
            raise QuarantineError("Invalid quarantine object identifier.")
        directory = self._open_directory()
        temporary = "." + secrets.token_hex(24) + ".stage"
        staged = published = False
        try:
            with self._quota.reserve(self._max_bytes) as charge:
                descriptor = self._create(temporary, directory)
                staged = True
                total = 0
                head = bytearray()
                with os.fdopen(descriptor, "wb") as output:
                    while True:
                        ask = min(_CHUNK_BYTES, self._max_bytes - total + 1)
                        chunk = stream.read(ask)
                        if not isinstance(chunk, bytes):
                            raise QuarantineError("The upload did not produce binary data.")
                        if not chunk:
                            break
                        if len(chunk) > ask or total + len(chunk) > self._max_bytes:
                            raise QuarantineError("The upload exceeds the quarantine size limit.")
                        if len(head) < len(_PNG):
                            head.extend(chunk[:len(_PNG) - len(head)])
                        total += len(chunk)
                        output.write(chunk)
                    alleged_format: Literal["png", "jpeg"]
                    if head.startswith(_PNG):
                        alleged_format = "png"
                    elif head.startswith(_JPEG):
                        alleged_format = "jpeg"
                    else:
                        raise QuarantineError("Empty or unsupported media signature.")
                    output.flush()
                    os.fsync(output.fileno())
                self._link(temporary, object_id, directory)
                published = True
                self._remove(temporary, directory)
                staged = False
                charge.commit(total)
            return QuarantinedMedia(object_id, alleged_format, total)
        except BaseException:
            try:
                if published:
                    self._remove(object_id, directory)
            finally:
                if staged:
                    self._remove(temporary, directory)
            raise
        finally:
            if directory is not None:
                os.close(directory)
