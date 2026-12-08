from datetime import UTC, datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from pydantic import ValidationError

from app.group_booking_policy import (
    AttendeeInterval,
    AttendeeVisit,
    BranchTravel,
    GroupBookingRequest,
    GroupItem,
    first_itinerary_conflict,
    has_attendee_overlap,
)


def test_group_request_size_unique_slots_and_strict_payload() -> None:
    slot = GroupItem(slot_id=uuid4())
    with pytest.raises(ValidationError):
        GroupBookingRequest(items=[slot])
    with pytest.raises(ValidationError):
        GroupBookingRequest(items=[slot, slot])
    with pytest.raises(ValidationError):
        GroupBookingRequest(items=[GroupItem(slot_id=uuid4()) for _ in range(6)])
    with pytest.raises(ValidationError):
        GroupItem.model_validate({"slot_id": uuid4(), "tenant_id": uuid4()})
    with pytest.raises(ValidationError):
        GroupBookingRequest.model_validate(
            {"items": [slot, GroupItem(slot_id=uuid4())], "accept_risk": "false"},
        )


def test_fingerprint_binds_attendee_order_and_risk_and_normalizes_timezone() -> None:
    items = [GroupItem(slot_id=uuid4()), GroupItem(slot_id=uuid4(), dependent_id=uuid4())]
    first = GroupBookingRequest(items=items, deadline=datetime.fromisoformat("2026-12-08T10:00:00+00:00"))
    same = GroupBookingRequest(items=items, deadline=datetime.fromisoformat("2026-12-08T15:30:00+05:30"))
    assert first.fingerprint() == same.fingerprint()
    assert first.fingerprint() != GroupBookingRequest(items=list(reversed(items)), deadline=first.deadline).fingerprint()
    assert first.fingerprint() != GroupBookingRequest(items=items, deadline=first.deadline, accept_risk=True).fingerprint()
    assert first.fingerprint() != GroupBookingRequest(items=[items[0], GroupItem(slot_id=items[1].slot_id)]).fingerprint()


def test_parallel_attendees_and_adjacent_appointments() -> None:
    now = datetime.now(UTC)
    later = now + timedelta(hours=1)
    own = AttendeeInterval(None, now, later)
    dependent = AttendeeInterval(uuid4(), now, later)
    assert not has_attendee_overlap([own, dependent])
    assert has_attendee_overlap([own, own])
    assert has_attendee_overlap([dependent, dependent])
    assert not has_attendee_overlap([AttendeeInterval(None, later, later + timedelta(hours=1)), own])



def visit(branch: UUID | None, at: datetime, attendee: UUID | None = None) -> AttendeeVisit:
    return AttendeeVisit(attendee, branch, at, at, at + timedelta(minutes=20), at + timedelta(minutes=30))


def test_unconfigured_cross_branch_remains_forbidden_without_affecting_other_attendees() -> None:
    start = datetime(2026, 12, 9, 9, tzinfo=UTC)
    a, b = uuid4(), uuid4()
    first = visit(a, start)
    assert first_itinerary_conflict([first, visit(b, start + timedelta(days=1))]) == "GROUP_BRANCH_CHANGE"
    assert first_itinerary_conflict([first, visit(None, start + timedelta(days=1))]) == "GROUP_BRANCH_CHANGE"
    assert first_itinerary_conflict([first, visit(b, start, uuid4())]) is None
    assert first_itinerary_conflict([first, visit(a, start + timedelta(minutes=19))]) == "GROUP_ITINERARY_CONFLICT"
    assert first_itinerary_conflict([first, visit(a, start + timedelta(minutes=20))]) is None


def test_directed_configured_travel_requires_full_buffer_from_upper_finish() -> None:
    start = datetime(2026, 12, 9, 9, tzinfo=UTC)
    a, b = uuid4(), uuid4()
    first = visit(a, start)
    to_b = BranchTravel(a, b, 15)
    almost = visit(b, start + timedelta(minutes=45, seconds=-1))
    exact = visit(b, (start + timedelta(minutes=45)).astimezone(timezone(timedelta(hours=5, minutes=30))))
    assert first_itinerary_conflict([almost, first], [to_b]) == "GROUP_TRAVEL_TIME_CONFLICT"
    assert first_itinerary_conflict([exact, first], [to_b]) is None
    assert first_itinerary_conflict([visit(b, start), visit(a, start + timedelta(minutes=50))], [to_b]) == (
        "GROUP_BRANCH_CHANGE")
    assert first_itinerary_conflict([first, visit(b, start + timedelta(minutes=30))], [
        BranchTravel(a, b, 0)]) is None


def test_invalid_or_ambiguous_travel_configuration_is_not_accepted() -> None:
    a, b = uuid4(), uuid4()
    for value in (-1, True):
        with pytest.raises(ValueError, match="nonnegative"):
            BranchTravel(a, b, value)
    with pytest.raises(ValueError, match="different branches"):
        BranchTravel(a, a, 0)
    with pytest.raises(ValueError, match="duplicate directions"):
        first_itinerary_conflict([], [BranchTravel(a, b, 5), BranchTravel(a, b, 0)])
    with pytest.raises(ValueError, match="timezone"):
        visit(a, datetime(2026, 12, 9, 9))
