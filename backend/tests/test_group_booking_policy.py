from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.group_booking_policy import (
    AttendeeInterval,
    GroupBookingRequest,
    GroupItem,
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
