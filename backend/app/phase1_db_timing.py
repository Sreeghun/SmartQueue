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
            self.elapsed[name] = self.elapsed.get(name, 0) + elapsed_ns
            self.counts[name] = self.counts.get(name, 0) + 1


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
