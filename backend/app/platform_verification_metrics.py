"""Compute verification workload from authoritative review attempts.

The caller enforces platform authorization and supplies complete review-attempt
facts. This pure calculation has no access to evidence, payments or identity.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID


@dataclass(frozen=True)
class VerificationAttempt:
    attempt_id: UUID
    business_id: UUID
    submitted_at: datetime
    decided_at: datetime | None = None


@dataclass(frozen=True)
class VerificationWorkload:
    completed_in_period: int
    median_turnaround_seconds: int | None
    pending_as_of_end: int
    oldest_pending_seconds: int | None


def verification_workload(
    attempts: Iterable[VerificationAttempt], start: datetime, end: datetime,
) -> VerificationWorkload:
    """Count decisions in [start, end), and pending attempts as of end.

    An attempt decided exactly at end belongs to the next reporting period.
    The median is rounded down to a whole second, preserving true zero. An
    exact duplicate counts once; conflicting versions are not treated as facts.
    """
    zero = timedelta(0)
    if start.utcoffset() != zero or end.utcoffset() != zero or start >= end:
        raise ValueError("A nonempty UTC reporting range is required")
    end = end.astimezone(UTC)
    seen: dict[UUID, VerificationAttempt] = {}
    completed: list[timedelta] = []
    pending = 0
    oldest: datetime | None = None
    for attempt in attempts:
        submitted = attempt.submitted_at
        decided = attempt.decided_at
        if submitted.utcoffset() != zero or (decided is not None and
                (decided.utcoffset() != zero or decided < submitted)):
            raise ValueError("Chronological UTC review facts are required")
        previous = seen.get(attempt.attempt_id)
        if previous is not None:
            if previous != attempt:
                raise ValueError("Conflicting records for one review attempt")
            continue
        seen[attempt.attempt_id] = attempt
        if decided is not None and start <= decided < end:
            completed.append(decided - submitted)
        elif submitted < end and (decided is None or decided >= end):
            pending += 1
            oldest = submitted if oldest is None else min(oldest, submitted)

    elapsed: int | None = None
    second = timedelta(seconds=1)
    if completed:
        completed.sort()
        middle = len(completed) // 2
        if len(completed) % 2:
            elapsed = completed[middle] // second
        else:
            elapsed = (completed[middle - 1] + completed[middle]) // (2 * second)
    return VerificationWorkload(
        completed_in_period=len(completed),
        median_turnaround_seconds=elapsed,
        pending_as_of_end=pending,
        oldest_pending_seconds=(end - oldest) // second if oldest is not None else None,
    )
