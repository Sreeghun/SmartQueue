"""Advisory gaps inside an operator-supplied working window; never reserves a slot."""
from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, Field

from .schemas import ApiSchema, UtcTimestamp
from .slot_assignment import SlotAssignment


class WalkInGapRequest(SlotAssignment):
    professional_id: UUID
    service_id: UUID
    window_start: AwareDatetime
    window_end: AwareDatetime
    buffer_min: int = Field(default=10, ge=0, le=120, strict=True)


class ReserveWalkInGap(WalkInGapRequest):
    confirm_one_reserve: bool = Field(strict=True)


class WalkInGapView(ApiSchema):
    state: Literal["candidate", "no_fit", "active_service", "unavailable"]
    starts_at: UtcTimestamp | None = None
    ends_at: UtcTimestamp | None = None


def ceil_minute(stamp: datetime) -> datetime:
    floor = stamp.replace(second=0, microsecond=0)
    return floor if floor == stamp else floor + timedelta(minutes=1)


def first_walk_in_gap(start: datetime, end: datetime, duration: timedelta,
                      occupied: Sequence[tuple[datetime, datetime]]) -> datetime | None:
    cursor = ceil_minute(start)
    for busy_start, busy_end in occupied:
        if cursor + duration > end:
            return None
        if cursor + duration <= busy_start:
            return cursor
        if busy_end > cursor:
            cursor = ceil_minute(busy_end)
    return cursor if cursor + duration <= end else None
