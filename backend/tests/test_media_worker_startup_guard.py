"""Exercise private worker startup refusals without scanning or opening storage."""

import sys
from unittest.mock import Mock

import pytest

from app import media_worker


@pytest.mark.parametrize(
    ("environment", "flag", "dsn", "message", "parse_expected"),
    [
        (None, "true", "postgresql+psycopg://127.0.0.1/smartqueue_test", "is disabled", False),
        ("production", "true", "postgresql+psycopg://127.0.0.1/smartqueue_test", "is disabled", False),
        ("development", "true", "postgresql+psycopg://127.0.0.1/smartqueue_test", "is disabled", False),
        ("test", None, "postgresql+psycopg://127.0.0.1/smartqueue_test", "is disabled", False),
        ("test", "1", "postgresql+psycopg://127.0.0.1/smartqueue_test", "is disabled", False),
        ("test", "true", None, "could not complete", False),
        ("test", "true", "postgresql+psycopg://127.0.0.1/smartqueue", "could not complete", True),
        ("test", "true", "postgresql+psycopg://example.invalid/smartqueue_test", "could not complete", True),
        ("test", "true", "postgresql+psycopg://127.0.0.1/smartqueue_test?connect_timeout=3",
         "could not complete", True),
        ("test", "true", "sqlite:///:memory:", "could not complete", True),
    ],
)
def test_worker_refuses_before_scanner_database_and_storage(
    monkeypatch, capsys, environment, flag, dsn, message, parse_expected,
):
    for name, value in (
        ("SMARTQUEUE_ENV", environment),
        ("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_WORKER", flag),
        ("TEST_DATABASE_URL", dsn),
    ):
        if value is None:
            monkeypatch.delenv(name, raising=False)
        else:
            monkeypatch.setenv(name, value)

    monkeypatch.setattr(sys, "argv", ["media_worker", "--tenant-id", "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"])
    parse = Mock(wraps=media_worker.make_url)
    never_initialize = Mock(side_effect=AssertionError("refused worker must not initialize dependencies"))
    monkeypatch.setattr(media_worker, "make_url", parse)
    for name in ("ClamdScanner", "create_engine", "PillowRasterDecoder", "Path", "MediaWorker"):
        monkeypatch.setattr(media_worker, name, never_initialize)

    assert media_worker.main() == 2
    output = capsys.readouterr()
    assert message in output.out
    assert not output.err
    if dsn is not None:
        assert dsn not in output.out
    if parse_expected:
        parse.assert_called_once_with(dsn)
    else:
        parse.assert_not_called()
    never_initialize.assert_not_called()
