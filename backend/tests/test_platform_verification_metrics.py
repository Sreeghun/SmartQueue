from dataclasses import replace
from datetime import UTC, datetime, timedelta, timezone
from uuid import UUID

import pytest

from app.platform_verification_metrics import VerificationAttempt, VerificationWorkload, verification_workload

START = datetime(2026, 12, 1, tzinfo=UTC)
END = START + timedelta(days=1)


def attempt(number: int, submitted: datetime, decided: datetime | None = None) -> VerificationAttempt:
    return VerificationAttempt(UUID(int=number), UUID(int=20), submitted, decided)


def test_no_activity_is_measured_zero_with_no_median_or_oldest_age() -> None:
    assert verification_workload([], START, END) == VerificationWorkload(0, None, 0, None)


def test_time_to_decision_uses_completion_window_with_exact_duplicate_counted_once() -> None:
    first = attempt(1, START - timedelta(seconds=1), START)
    second = attempt(2, START, START + timedelta(seconds=4))
    earlier = attempt(3, START - timedelta(hours=1), START - timedelta(seconds=1))
    assert verification_workload([second, first, first, earlier], START, END) == VerificationWorkload(2, 2, 0, None)


def test_pending_includes_earlier_submissions_and_excludes_future_attempts() -> None:
    oldest = attempt(1, START - timedelta(days=2))
    boundary = attempt(2, START, END)
    future = attempt(3, END, END)
    result = verification_workload([oldest, future, boundary, boundary], START, END)
    assert result == VerificationWorkload(0, None, 2, 3 * 86_400)
    assert verification_workload([boundary], END, END + timedelta(days=1)).completed_in_period == 1


def test_actual_instant_decision_is_not_unavailable() -> None:
    assert verification_workload([attempt(1, START, START)], START, END).median_turnaround_seconds == 0


def test_conflicting_duplicate_is_rejected() -> None:
    first = attempt(1, START)
    with pytest.raises(ValueError, match="Conflicting"):
        verification_workload([first, replace(first, business_id=UUID(int=42))], START, END)


@pytest.mark.parametrize("bad", [
    attempt(1, START.replace(tzinfo=None)),
    attempt(1, START, START - timedelta(seconds=1)),
    attempt(1, START, START.astimezone(timezone(timedelta(hours=5, minutes=30)))),
])
def test_invalid_review_timestamps_are_rejected(bad: VerificationAttempt) -> None:
    with pytest.raises(ValueError, match="Chronological UTC"):
        verification_workload([bad], START, END)


@pytest.mark.parametrize(("start", "end"), [(START, START), (START.replace(tzinfo=None), END)])
def test_invalid_reporting_window_is_rejected(start: datetime, end: datetime) -> None:
    with pytest.raises(ValueError, match="nonempty UTC"):
        verification_workload([], start, end)
