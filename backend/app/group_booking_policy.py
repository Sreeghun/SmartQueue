"""Request and attendee invariants for atomic group appointment booking."""
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import sha256
from typing import Self
from uuid import UUID

from pydantic import AwareDatetime, Field, model_validator

from .schemas import ApiSchema

MAX_ACTIVE_CUSTOMER_APPOINTMENTS = 5


class GroupItem(ApiSchema):
    slot_id: UUID
    dependent_id: UUID | None = None


class GroupBookingRequest(ApiSchema):
    items: list[GroupItem] = Field(min_length=2, max_length=MAX_ACTIVE_CUSTOMER_APPOINTMENTS)
    deadline: AwareDatetime | None = None
    accept_risk: bool = Field(default=False, strict=True)

    @model_validator(mode="after")
    def distinct_slots(self) -> Self:
        if len({item.slot_id for item in self.items}) != len(self.items):
            raise ValueError("Each reservation needs a distinct appointment slot.")
        return self

    def fingerprint(self) -> str:
        """Bind a retry to the complete ordered request, with an absolute deadline."""
        canonical = self
        if self.deadline is not None:
            canonical = self.model_copy(update={"deadline": self.deadline.astimezone(UTC)})
        return sha256(("group-booking:v1:" + canonical.model_dump_json()).encode()).hexdigest()


@dataclass(frozen=True)
class AttendeeInterval:
    """Use verified DB slot timestamps, not values supplied by the caller."""

    dependent_id: UUID | None
    starts_at: datetime
    ends_at: datetime


def has_attendee_overlap(items: Sequence[AttendeeInterval]) -> bool:
    """Parallel slots are allowed only for distinct attendees."""
    latest_end: dict[UUID | None, datetime] = {}
    for interval in sorted(items, key=lambda item: item.starts_at):
        if interval.ends_at <= interval.starts_at:
            raise ValueError("An appointment interval must have positive duration.")
        previous_end = latest_end.get(interval.dependent_id)
        if previous_end is not None and interval.starts_at < previous_end:
            return True
        latest_end[interval.dependent_id] = interval.ends_at
    return False
