from dataclasses import replace
from datetime import UTC, datetime, timedelta, timezone
from uuid import UUID

import pytest

from app.subscription_appointment_continuity import (
    ContinuityAppointment,
    ContinuityStaff,
    ContinuityTerm,
    allows_continuity_lookup,
)

TENANT, OTHER, ACCOUNT, BOOKING = (UUID(int=index) for index in range(1, 5))
PAID_THROUGH = datetime(2030, 3, 20, 12, 0, tzinfo=UTC)
CUTOFF = PAID_THROUGH + timedelta(days=3)
EPSILON = timedelta(microseconds=1)
STAFF = ContinuityStaff(ACCOUNT, TENANT, "receptionist", True, True)
TERM = ContinuityTerm(TENANT, True, False, True, PAID_THROUGH)
APPOINTMENT = ContinuityAppointment(BOOKING, TENANT, CUTOFF - EPSILON, "confirmed", "appointment")


def decision(**overrides):
    args = dict(session_account_id=ACCOUNT, tenant_id=TENANT, appointment_id=BOOKING,
                staff=STAFF, term=TERM, appointment=APPOINTMENT, now=CUTOFF)
    return allows_continuity_lookup(**{**args, **overrides})


@pytest.mark.parametrize("role", ["owner", "manager", "receptionist"])
def test_exact_cutoff_is_first_eligible_instant_for_authorized_reception(role):
    assert not decision(staff=replace(STAFF, role=role), now=CUTOFF - EPSILON)
    assert decision(staff=replace(STAFF, role=role))
    assert decision(staff=replace(STAFF, role=role), now=CUTOFF + EPSILON)


@pytest.mark.parametrize("overrides", [
    {"session_account_id": None}, {"session_account_id": OTHER},
    {"tenant_id": OTHER}, {"appointment_id": OTHER},
    {"staff": None}, {"term": None}, {"appointment": None},
    {"staff": replace(STAFF, account_id=OTHER)}, {"staff": replace(STAFF, tenant_id=OTHER)},
    {"staff": replace(STAFF, membership_active=False)}, {"staff": replace(STAFF, reception_authorized=False)},
    {"staff": replace(STAFF, role="counter_staff")}, {"staff": replace(STAFF, role="customer")},
    {"staff": replace(STAFF, role="platform_admin")},
    {"term": replace(TERM, tenant_id=OTHER)}, {"term": replace(TERM, tenant_active=False)},
    {"term": replace(TERM, platform_suspended=True)}, {"term": replace(TERM, payment_verified=False)},
    {"term": replace(TERM, paid_through=None)}, {"term": replace(TERM, paid_through=CUTOFF + EPSILON)},
    {"appointment": replace(APPOINTMENT, tenant_id=OTHER)}, {"appointment": replace(APPOINTMENT, id=OTHER)},
    {"appointment": replace(APPOINTMENT, status="cancelled")}, {"appointment": replace(APPOINTMENT, status="checked_in")},
    {"appointment": replace(APPOINTMENT, status="completed")}, {"appointment": replace(APPOINTMENT, allocation="walk_in")},
    {"appointment": replace(APPOINTMENT, created_at=CUTOFF)},
    {"appointment": replace(APPOINTMENT, created_at=CUTOFF + EPSILON), "now": CUTOFF + timedelta(days=1)},
])
def test_missing_mismatched_or_ineligible_facts_fail_closed(overrides):
    assert not decision(**overrides)


@pytest.mark.parametrize("non_utc", [None, timezone(timedelta(hours=5, minutes=30))])
def test_requires_utc_instants_for_every_boundary(non_utc):
    assert not decision(now=CUTOFF.astimezone(non_utc) if non_utc else CUTOFF.replace(tzinfo=None))
    assert not decision(term=replace(TERM, paid_through=PAID_THROUGH.replace(tzinfo=non_utc)))
    assert not decision(appointment=replace(APPOINTMENT, created_at=APPOINTMENT.created_at.replace(tzinfo=non_utc)))
