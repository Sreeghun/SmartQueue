"""Verify the test-only timing configuration through the actual app lifespan."""

import asyncio
from unittest.mock import Mock

import pytest
from fastapi import FastAPI
from sqlalchemy import create_engine
from sqlalchemy.pool import QueuePool

from app import main, mobile_push, phase1_db_timing, recurring


@pytest.mark.parametrize(
    ("environment", "timing_flag", "expect_timing"),
    [
        (None, "1", False),  # Unset defaults to production.
        ("production", "1", False),
        ("development", "1", False),
        ("test", None, False),
        ("test", "1", True),
    ],
)
def test_lifespan_keeps_diagnostic_db_instrumentation_in_opted_in_test_only(
    monkeypatch, environment, timing_flag, expect_timing,
):
    for name, value in (
        ("SMARTQUEUE_ENV", environment),
        ("WINTERFELL_PHASE1_TIMINGS", timing_flag),
        ("SMARTQUEUE_ENABLE_MOCK_OTP", None),
        ("SMARTQUEUE_ENABLE_WAITLIST_REOFFER", None),
        ("DATABASE_URL", "postgresql+psycopg://fixture@127.0.0.1:1/offline_config_fixture"),
        ("SMARTQUEUE_SECRET", "synthetic-in-process-configuration-test-only"),
    ):
        if value is None:
            monkeypatch.delenv(name, raising=False)
        else:
            monkeypatch.setenv(name, value)

    never_connect = Mock(side_effect=AssertionError("startup fixture must not connect to a database"))
    install_sql = Mock(wraps=phase1_db_timing.install_sql_timing)

    def build_offline_engine(*args, **kwargs):
        return create_engine(*args, **kwargs, creator=never_connect)

    monkeypatch.setattr(main, "create_engine", build_offline_engine)
    monkeypatch.setattr(phase1_db_timing, "install_sql_timing", install_sql)
    monkeypatch.setattr(recurring, "refresh_due", lambda _engine: None)
    monkeypatch.setattr(mobile_push, "push_configured", lambda: False)

    async def run():
        isolated_app = FastAPI()
        async with main.lifespan(isolated_app):
            assert isolated_app.state.mock_code is None
            engine = isolated_app.state.engine
            assert type(engine.pool) is (phase1_db_timing.TimedQueuePool if expect_timing else QueuePool)
            if expect_timing:
                install_sql.assert_called_once_with(engine)
            else:
                install_sql.assert_not_called()

    asyncio.run(run())
    never_connect.assert_not_called()
