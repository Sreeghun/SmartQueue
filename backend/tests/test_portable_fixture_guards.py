"""Offline cold-target safety checks for the synthetic logical restore fixture."""

import importlib.util
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import Mock

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "phase1_portable_fixture.py"
SPEC = importlib.util.spec_from_file_location("phase1_portable_fixture", SCRIPT)
assert SPEC is not None and SPEC.loader is not None
fixture = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(fixture)

pytestmark = pytest.mark.skipif(os.name != "posix", reason="Portable fixture uses POSIX private directories")


def url(database, port, password):
    return f"postgresql+psycopg://wf_recovery:{password}@127.0.0.1:{port}/{database}"


@pytest.mark.parametrize(
    ("action", "target", "target_port", "target_password", "state", "reason"),
    [
        ("verify", "wf_source", 55524, "a" * 48, "private", "outside the disposable"),
        ("verify", "wf_restored", 55525, "a" * 48, "private", "distinct loopback ports and credentials"),
        ("verify", "wf_restored", 55524, "b" * 48, "private", "distinct loopback ports and credentials"),
        ("verify", "wf_restored", 55524, "a" * 48, "missing", "FileNotFoundError"),
        ("verify", "wf_restored", 55524, "a" * 48, "wide", "private, bounded regular file"),
        ("verify", "wf_restored", 55524, "a" * 48, "wrong_version", "Unexpected fixture receipt version"),
        ("seed", "wf_source", 55524, "a" * 48, "private", "Refusing an existing fixture receipt"),
    ],
)
def test_recovery_fixture_rejects_inconsistent_target_or_receipt_before_app_access(
    monkeypatch, capsys, action, target, target_port, target_password, state, reason,
):
    neighbor_password = "b" * 48
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("WINTERFELL_PORTABLE_FIXTURE", "1")
    monkeypatch.setenv("SMARTQUEUE_SECRET", "synthetic-fixture-guard-not-for-deployment")
    monkeypatch.setenv("DATABASE_URL", url(target, target_port, target_password))
    monkeypatch.setenv("WINTERFELL_PORTABLE_NEIGHBOR_URL", url("wf_neighbor", 55525, neighbor_password))
    # Only assertions, never initializing an app, PostgreSQL pools, or listeners.
    never_open = Mock(side_effect=AssertionError("a refused fixture must not open an application"))
    monkeypatch.setattr(fixture, "application", never_open)
    # main() prepends the backend path; give it a disposable test list.
    monkeypatch.setattr(sys, "path", sys.path.copy())

    with tempfile.TemporaryDirectory(dir="/tmp", prefix="wf-portable.") as directory:
        path = Path(directory) / "fixture.json"
        original = b'{"format":2}' if state == "wrong_version" else b'{"format":1}'
        if state != "missing":
            path.write_bytes(original)
            path.chmod(0o644 if state == "wide" else 0o600)
        monkeypatch.setattr(sys, "argv", ["phase1_portable_fixture", action, str(path)])
        assert fixture.main() == 1
        if state != "missing":
            assert path.read_bytes() == original
        else:
            assert not path.exists()
    output = capsys.readouterr()
    assert output.out == ""
    assert reason in output.err
    assert target_password not in output.err and neighbor_password not in output.err
    never_open.assert_not_called()
