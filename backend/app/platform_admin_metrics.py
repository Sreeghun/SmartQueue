"""Read-only metrics over authoritative business activity supplied by the caller.

The caller enforces platform authorization, converts the reporting timezone to a
UTC range, and supplies complete registration history and verified event facts.
No payments, revenue, or database access are inferred here.
"""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from uuid import UUID


class BusinessActivityKind(StrEnum):
    REGISTERED = "registered"
    SUBMITTED = "submitted"
    APPROVED = "approved"
    VERIFIED_PAID_ACTIVATION = "verified_paid_activation"


@dataclass(frozen=True)
class BusinessActivity:
    business_id: UUID
    kind: BusinessActivityKind
    at: datetime


@dataclass(frozen=True)
class BusinessFunnel:
    registered: int
    submitted: int
    approved: int
    first_verified_paid_active: int


def business_funnel(events: Iterable[BusinessActivity], start: datetime, end: datetime) -> BusinessFunnel:
    """Count the registration cohort in [start, end), progressing only by end."""
    if start.utcoffset() != timedelta(0) or end.utcoffset() != timedelta(0) or end <= start:
        raise ValueError("A nonempty UTC reporting range is required")
    histories: dict[UUID, list[BusinessActivity]] = defaultdict(list)
    for event in events:
        if event.at.utcoffset() != timedelta(0) or not isinstance(event.kind, BusinessActivityKind):
            raise ValueError("An authoritative UTC business activity event is required")
        if event.at < end:
            histories[event.business_id].append(event)

    registered = submitted = approved = activated = 0
    for history in histories.values():
        registration = min((event.at for event in history if event.kind is BusinessActivityKind.REGISTERED),
                           default=None)
        if registration is None or registration < start:
            continue
        registered += 1

        def first(kind: BusinessActivityKind, after: datetime) -> datetime | None:
            return min((event.at for event in history if event.kind is kind and event.at >= after), default=None)

        submission = first(BusinessActivityKind.SUBMITTED, registration)
        if submission is None:
            continue
        submitted += 1
        approval = first(BusinessActivityKind.APPROVED, submission)
        if approval is None:
            continue
        approved += 1
        if first(BusinessActivityKind.VERIFIED_PAID_ACTIVATION, approval) is not None:
            activated += 1
    return BusinessFunnel(registered, submitted, approved, activated)
