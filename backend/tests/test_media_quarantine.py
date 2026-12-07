import os
import re
from collections.abc import Iterator
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
from threading import Lock
from types import SimpleNamespace

import pytest

from app.media_quarantine import (
    MediaQuarantine,
    QuarantineError,
    QuarantineQuotaExceeded,
    QuotaReservation,
)

PNG = b"\x89PNG\r\n\x1a\n"


class Charge:
    def __init__(self, upper_bound: int) -> None:
        self.upper_bound = upper_bound
        self.actual: int | None = None

    def commit(self, actual_bytes: int) -> None:
        assert 0 < actual_bytes <= self.upper_bound and self.actual is None
        self.actual = actual_bytes


class MemoryQuota:
    """Atomic for these in-process tests only; not a production quota adapter."""

    def __init__(self, capacity: int = 64) -> None:
        self.capacity = capacity
        self.held = 0
        self.used = 0
        self._lock = Lock()

    @contextmanager
    def reserve(self, upper_bound: int) -> Iterator[QuotaReservation]:
        with self._lock:
            if self.held + self.used + upper_bound > self.capacity:
                raise QuarantineQuotaExceeded("No quota available.")
            self.held += upper_bound
        charge = Charge(upper_bound)
        try:
            yield charge
        except BaseException:
            with self._lock:
                self.held -= upper_bound
            raise
        else:
            with self._lock:
                self.held -= upper_bound
                if charge.actual is not None:
                    self.used += charge.actual


@pytest.fixture
def private_root(tmp_path: Path) -> Path:
    root = tmp_path / "private-store"
    root.mkdir(mode=0o700)
    return root


def test_opaque_atomic_staging_and_actual_quota_charge(private_root: Path) -> None:
    quota = MemoryQuota()
    store = MediaQuarantine(private_root, quota, max_bytes=32)
    alleged_png = PNG + b"not a valid decoded image"
    # A magic prefix classifies a submission, but does not verify or publish it.
    payload = alleged_png[:32]
    staged = store.put(BytesIO(payload))
    assert re.fullmatch(r"[0-9a-f]{48}", staged.object_id)
    assert staged.alleged_format == "png"
    assert staged.byte_count == len(payload)
    assert [item.name for item in private_root.iterdir()] == [staged.object_id]
    assert (private_root / staged.object_id).read_bytes() == payload
    if os.name == "posix":
        assert (private_root / staged.object_id).stat().st_mode & 0o077 == 0
    assert quota.held == 0
    assert quota.used == len(payload)


def test_jpeg_signature_across_partial_reads(private_root: Path) -> None:
    class Fragmented(BytesIO):
        def read(self, size: int = -1, /) -> bytes:
            return super().read(1 if size > 0 else size)

    payload = b"\xff\xd8\xfftest"
    result = MediaQuarantine(private_root, MemoryQuota(), max_bytes=16).put(Fragmented(payload))
    assert result.alleged_format == "jpeg"
    assert result.byte_count == len(payload)


@pytest.mark.parametrize("payload", [b"", b"not an image", PNG + b"x" * 25])
def test_rejected_input_releases_reservation_and_removes_partial_file(private_root: Path, payload: bytes) -> None:
    quota = MemoryQuota()
    with pytest.raises(QuarantineError):
        MediaQuarantine(private_root, quota, max_bytes=32).put(BytesIO(payload))
    assert list(private_root.iterdir()) == []
    assert quota.held == quota.used == 0


def test_quota_denial_never_reads_input(private_root: Path) -> None:
    class MustNotRead(BytesIO):
        def read(self, size: int = -1, /) -> bytes:
            raise AssertionError("Stream was read without quota.")

    quota = MemoryQuota(capacity=8)
    with pytest.raises(QuarantineQuotaExceeded):
        MediaQuarantine(private_root, quota, max_bytes=16).put(MustNotRead(PNG))
    assert list(private_root.iterdir()) == []


def test_storage_failure_does_not_retain_partial_bytes(private_root: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def storage_failure(fd: int) -> None:
        raise OSError("simulated full disk")

    monkeypatch.setattr(os, "fsync", storage_failure)
    quota = MemoryQuota()
    with pytest.raises(OSError, match="simulated full disk"):
        MediaQuarantine(private_root, quota, max_bytes=16).put(BytesIO(PNG))
    assert list(private_root.iterdir()) == []
    assert quota.held == quota.used == 0


def test_existing_object_is_not_replaced(private_root: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    existing = private_root / ("a" * 48)
    existing.write_bytes(b"existing")
    values = iter(["a" * 48, "b" * 48])
    monkeypatch.setattr("app.media_quarantine.secrets.token_hex", lambda _: next(values))
    quota = MemoryQuota()
    with pytest.raises(FileExistsError):
        MediaQuarantine(private_root, quota, max_bytes=16).put(BytesIO(PNG))
    assert list(private_root.iterdir()) == [existing]
    assert existing.read_bytes() == b"existing"
    assert quota.held == quota.used == 0


def test_rejects_replaced_directory(private_root: Path) -> None:
    store = MediaQuarantine(private_root, MemoryQuota(), max_bytes=16)
    private_root.rename(private_root.with_name("old-private-store"))
    private_root.mkdir(mode=0o700)
    with pytest.raises(QuarantineError, match="directory changed"):
        store.put(BytesIO(PNG))
    assert list(private_root.iterdir()) == []


def test_rejects_reparse_point_in_ancestor(private_root: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    lstat = type(private_root).lstat

    def reported_stat(path: Path) -> os.stat_result | SimpleNamespace:
        result = lstat(path)
        if path == private_root.parent:
            return SimpleNamespace(st_mode=result.st_mode, st_file_attributes=0x400)
        return result

    monkeypatch.setattr(type(private_root), "lstat", reported_stat)
    with pytest.raises(QuarantineError, match="links or reparse points"):
        MediaQuarantine(private_root, MemoryQuota(), max_bytes=16)


def test_rejects_linked_root(private_root: Path) -> None:
    link = private_root.with_name("linked-store")
    try:
        link.symlink_to(private_root, target_is_directory=True)
    except OSError:
        pytest.skip("Symlink creation is unavailable.")
    with pytest.raises(QuarantineError, match="links or reparse points"):
        MediaQuarantine(link, MemoryQuota(), max_bytes=16)


def test_quota_commit_failure_removes_completed_object(private_root: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def fail_commit(self: Charge, actual_bytes: int) -> None:
        raise RuntimeError("quota provider unavailable")

    monkeypatch.setattr(Charge, "commit", fail_commit)
    quota = MemoryQuota()
    with pytest.raises(RuntimeError, match="quota provider unavailable"):
        MediaQuarantine(private_root, quota, max_bytes=16).put(BytesIO(PNG))
    assert list(private_root.iterdir()) == []
    assert quota.held == quota.used == 0
