"""Synthetic coverage of the internal backup-code primitive."""

from uuid import uuid4

import pytest

from app import privileged_mfa_backup_codes as recovery

KEY = bytes(range(32))


def test_batch_contains_eight_independently_generated_codes() -> None:
    codes = recovery.BackupCodes(KEY)
    user, version = uuid4(), uuid4()
    batch = codes.issue(user, version)
    assert len(batch) == 8
    assert len({item.display for item in batch}) == 8
    assert len({item.digest for item in batch}) == 8
    for item in batch:
        assert len(item.digest) == 32
        assert codes.digest(user, version, item.display.lower()) == item.digest
        assert item.display not in repr(item)
        assert repr(item.digest) not in repr(item)


def test_digests_bind_account_factor_version_and_key() -> None:
    codes = recovery.BackupCodes(KEY)
    user, version = uuid4(), uuid4()
    item = codes.issue(user, version)[0]
    assert codes.digest(uuid4(), version, item.display) != item.digest
    assert codes.digest(user, uuid4(), item.display) != item.digest
    assert recovery.BackupCodes(bytes(reversed(KEY))).digest(user, version, item.display) != item.digest


@pytest.mark.parametrize("bad", ["", "0" * 32, "0000-" * 8, "A" * 10_000, "-".join(["１２３４"] * 8)])
def test_rejects_malformed_and_non_ascii_codes(bad: str) -> None:
    assert recovery.BackupCodes(KEY).digest(uuid4(), uuid4(), bad) is None


def test_rejects_wrong_key_length_and_does_not_issue_partial_batches(monkeypatch) -> None:
    with pytest.raises(ValueError, match="dedicated 32-byte key"):
        recovery.BackupCodes(b"x" * 31)
    monkeypatch.setattr(recovery.secrets, "token_hex", lambda size: "4F" * size)
    with pytest.raises(RuntimeError, match="complete backup-code batch"):
        recovery.BackupCodes(KEY).issue(uuid4(), uuid4())
