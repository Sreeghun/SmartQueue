"""Request and attendee invariants for atomic group appointment booking."""
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import Literal, Self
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



TravelConflict = Literal["GROUP_BRANCH_CHANGE", "GROUP_ITINERARY_CONFLICT", "GROUP_TRAVEL_TIME_CONFLICT"]


@dataclass(frozen=True)
class BranchTravel:
    """Verified, directional travel policy between named branches of one business."""

    origin: UUID
    destination: UUID
    minutes: int

    def __post_init__(self) -> None:
        if self.origin == self.destination:
            raise ValueError("Travel routes must connect different branches.")
        if type(self.minutes) is not int or self.minutes < 0:
            raise ValueError("Travel time must be a nonnegative whole number of minutes.")


@dataclass(frozen=True)
class AttendeeVisit:
    """Server inputs from scoped slot assignments and a server forecast, never a booking request."""

    attendee_id: UUID | None
    branch_id: UUID | None
    starts_at: datetime
    estimated_start: datetime
    estimated_finish: datetime
    upper_finish: datetime

    def __post_init__(self) -> None:
        for when in (self.starts_at, self.estimated_start, self.estimated_finish, self.upper_finish):
            if when.utcoffset() is None:
                raise ValueError("Itinerary timestamps must include a timezone.")
        if not (self.estimated_start.astimezone(UTC) <= self.estimated_finish.astimezone(UTC)
                <= self.upper_finish.astimezone(UTC)):
            raise ValueError("Itinerary forecast is out of order.")


def first_itinerary_conflict(visits: Sequence[AttendeeVisit], routes: Sequence[BranchTravel] = ()) -> TravelConflict | None:
    """Evaluate same-attendee transitions for one tenant; unknown cross-branch travel fails closed.

    A caller must scope attendees and routes to its authorized group and tenant before calling.
    With no configured routes, this preserves the same-location-only checkout policy. For routed
    transitions we require time after the earlier upper finish, not its point estimate.
    """
    travel_minutes: dict[tuple[UUID, UUID], int] = {}
    for route in routes:
        pair = (route.origin, route.destination)
        if pair in travel_minutes:
            raise ValueError("Travel routes cannot contain duplicate directions.")
        travel_minutes[pair] = route.minutes

    previous: dict[UUID | None, AttendeeVisit] = {}
    for visit in sorted(visits, key=lambda item: item.starts_at.astimezone(UTC)):
        earlier = previous.get(visit.attendee_id)
        if earlier is not None:
            next_start = visit.estimated_start.astimezone(UTC)
            if earlier.branch_id == visit.branch_id:
                if earlier.estimated_finish.astimezone(UTC) > next_start:
                    return "GROUP_ITINERARY_CONFLICT"
            else:
                if earlier.branch_id is None or visit.branch_id is None:
                    return "GROUP_BRANCH_CHANGE"
                minutes = travel_minutes.get((earlier.branch_id, visit.branch_id))
                if minutes is None:
                    return "GROUP_BRANCH_CHANGE"
                # Compare available whole minutes without constructing an unbounded timedelta.
                if (next_start - earlier.upper_finish.astimezone(UTC)) // timedelta(minutes=1) < minutes:
                    return "GROUP_TRAVEL_TIME_CONFLICT"
        previous[visit.attendee_id] = visit
    return None
