"""Opt-in test-only database timings; collect durations and counts, never SQL text."""
import os
from contextvars import ContextVar, Token
from dataclasses import dataclass, field
from threading import Lock
from time import perf_counter_ns

from sqlalchemy import event
from sqlalchemy.engine import Engine
from sqlalchemy.pool import QueuePool


@dataclass
class _DatabaseTiming:
    elapsed: dict[str, int] = field(default_factory=dict)
    counts: dict[str, int] = field(default_factory=dict)
    lock: Lock = field(default_factory=Lock)

    def record(self, name: str, start_ns: int) -> None:
        elapsed_ns = perf_counter_ns() - start_ns
        with self.lock:
            self._record_elapsed_locked(name, elapsed_ns)

    def _record_elapsed_locked(self, name: str, elapsed_ns: int) -> None:
        self.elapsed[name] = self.elapsed.get(name, 0) + elapsed_ns
        self.counts[name] = self.counts.get(name, 0) + 1

    def record_booking(self, started_ns: int, acquired_ns: int, committed_ns: int) -> None:
        with self.lock:
            self._record_elapsed_locked("wf_booking_tenant_acquire", acquired_ns - started_ns)
            self._record_elapsed_locked("wf_booking_locked_commit", committed_ns - acquired_ns)


# AnyIO copies context into sync workers. The copied value refers to the same
# request-local accumulator, including when dependency and endpoint run on
# different workers. Requests that do not open a scope accumulate nothing.
_current: ContextVar[_DatabaseTiming | None] = ContextVar("phase1_database_timing", default=None)
_SQL_START = "_winterfell_phase1_sql_start"


def database_timing_enabled(environment: str) -> bool:
    return environment == "test" and os.environ.get("WINTERFELL_PHASE1_TIMINGS") == "1"


def start_database_timing() -> Token[_DatabaseTiming | None]:
    return _current.set(_DatabaseTiming())


def stop_database_timing(token: Token[_DatabaseTiming | None]) -> None:
    _current.reset(token)


def database_timing_metrics() -> dict[str, float]:
    timing = _current.get()
    if timing is None:
        return {}
    with timing.lock:
        return {name: value / 1_000_000 for name, value in timing.elapsed.items()}


def database_timing_counts() -> dict[str, int]:
    timing = _current.get()
    if timing is None:
        return {}
    with timing.lock:
        return dict(timing.counts)


def booking_timing_checkpoint() -> int | None:
    """Only an explicitly enabled test request may collect booking spans."""
    if _current.get() is None or not database_timing_enabled(os.getenv("SMARTQUEUE_ENV", "")):
        return None
    return perf_counter_ns()


def record_committed_booking_timing(started_ns: int, acquired_ns: int) -> None:
    """Publish the pair together, only after the new booking commit succeeds."""
    committed_ns = booking_timing_checkpoint()
    timing = _current.get()
    if committed_ns is not None and timing is not None:
        timing.record_booking(started_ns, acquired_ns, committed_ns)


class TimedQueuePool(QueuePool):
    def connect(self):
        timing = _current.get()
        if timing is None:
            return super().connect()
        start_ns = perf_counter_ns()
        try:
            return super().connect()
        finally:
            # Acquisition includes creation, pre-ping and reconnect work;
            # it is not exclusively time spent waiting on pool capacity.
            timing.record("wf_db_acquire", start_ns)


def install_sql_timing(engine: Engine) -> None:
    """Count driver cursor execution; exclude Python row consumption and ORM work."""

    def before_cursor_execute(_conn, _cursor, _statement, _parameters, context, _executemany) -> None:
        timing = _current.get()
        if timing is not None:
            setattr(context, _SQL_START, (timing, perf_counter_ns()))

    def finish(context) -> None:
        started = getattr(context, _SQL_START, None)
        if started is not None:
            delattr(context, _SQL_START)
            timing, start_ns = started
            timing.record("wf_sql", start_ns)

    def after_cursor_execute(_conn, _cursor, _statement, _parameters, context, _executemany) -> None:
        finish(context)

    def handle_error(exception_context) -> None:
        finish(exception_context.execution_context)

    event.listen(engine, "before_cursor_execute", before_cursor_execute)
    event.listen(engine, "after_cursor_execute", after_cursor_execute)
    event.listen(engine, "handle_error", handle_error)
