import os
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from threading import Barrier

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import DBAPIError, TimeoutError

from app.phase1_db_timing import (
    TimedQueuePool,
    database_timing_counts,
    database_timing_enabled,
    database_timing_metrics,
    install_sql_timing,
    start_database_timing,
    stop_database_timing,
)


def test_only_explicit_test_environment_enables_instrumentation(monkeypatch):
    monkeypatch.delenv("WINTERFELL_PHASE1_TIMINGS", raising=False)
    assert not database_timing_enabled("test")
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", "true")
    assert not database_timing_enabled("test")
    monkeypatch.setenv("WINTERFELL_PHASE1_TIMINGS", "1")
    assert database_timing_enabled("test")
    assert not database_timing_enabled("development")
    assert not database_timing_enabled("production")


@pytest.fixture
def engine():
    value = create_engine("sqlite://", poolclass=TimedQueuePool, pool_size=1, max_overflow=0,
                          pool_timeout=0, pool_pre_ping=True,
                          connect_args={"check_same_thread": False})
    install_sql_timing(value)
    try:
        yield value
    finally:
        value.dispose()


def test_phase_totals_measure_fresh_acquisition_and_sql_in_copied_context(engine):
    def execute():
        with engine.connect() as conn:
            assert conn.execute(text("SELECT :value"), {"value": 81}).scalar_one() == 81
            assert conn.execute(text("SELECT 32")).scalar_one() == 32
            assert database_timing_counts() == {"wf_db_acquire": 1, "wf_sql": 2}

    execute_outside_scope = engine.connect()
    execute_outside_scope.close()
    assert database_timing_metrics() == {}
    outer = start_database_timing()
    try:
        assert database_timing_metrics() == {}
        with ThreadPoolExecutor(max_workers=1) as pool:
            pool.submit(copy_context().run, execute).result(timeout=5)
        assert database_timing_counts() == {"wf_db_acquire": 1, "wf_sql": 2}
        metrics = database_timing_metrics()
        assert set(metrics) == {"wf_db_acquire", "wf_sql"}
        assert all(duration > 0 for duration in metrics.values())
        inner = start_database_timing()
        try:
            assert database_timing_metrics() == {}
        finally:
            stop_database_timing(inner)
        assert database_timing_metrics() == metrics
    finally:
        stop_database_timing(outer)
    assert database_timing_metrics() == {}
    assert database_timing_counts() == {}


def test_failed_driver_execute_and_pool_attempt_count_once(engine):
    scope = start_database_timing()
    try:
        with engine.connect() as conn:
            with pytest.raises(TimeoutError):
                engine.connect()
            with pytest.raises(DBAPIError):
                conn.execute(text("SELECT 1 FROM missing_timing_test_table"))
            assert conn.execute(text("SELECT 1")).scalar_one() == 1
        assert database_timing_counts() == {"wf_db_acquire": 2, "wf_sql": 2}
        assert all(duration > 0 for duration in database_timing_metrics().values())
    finally:
        stop_database_timing(scope)


def test_parallel_scopes_only_observe_their_own_copied_workers():
    engine = create_engine("sqlite://", poolclass=TimedQueuePool, pool_size=2,
                           connect_args={"check_same_thread": False})
    install_sql_timing(engine)
    together = Barrier(2)

    def execute(count):
        token = start_database_timing()
        try:
            together.wait(timeout=5)
            with engine.connect() as conn:
                for _ in range(count):
                    assert conn.execute(text("SELECT 1")).scalar_one() == 1
            return database_timing_counts()
        finally:
            stop_database_timing(token)

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            counts = list(pool.map(execute, (1, 3)))
        assert counts == [{"wf_db_acquire": 1, "wf_sql": 1}, {"wf_db_acquire": 1, "wf_sql": 3}]
        assert database_timing_metrics() == {}
    finally:
        engine.dispose()


def test_psycopg_reuse_counts_pre_ping_only_as_part_of_acquisition():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("Requires a disposable PostgreSQL test database.")
    parsed = make_url(url)
    if (parsed.drivername, parsed.database, parsed.host) != ("postgresql+psycopg", "smartqueue_test", "127.0.0.1"):
        pytest.fail("Requires loopback disposable smartqueue_test.")
    engine = create_engine(parsed, poolclass=TimedQueuePool, pool_pre_ping=True, hide_parameters=True)
    install_sql_timing(engine)
    token = start_database_timing()
    try:
        for expected in (1, 2):
            with engine.connect() as conn:
                assert conn.execute(text("SELECT 1")).scalar_one() == 1
            assert database_timing_counts() == {"wf_db_acquire": expected, "wf_sql": expected}
        assert all(value > 0 for value in database_timing_metrics().values())
    finally:
        stop_database_timing(token)
        engine.dispose()
