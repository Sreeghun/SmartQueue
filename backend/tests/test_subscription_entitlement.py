from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from app.subscription_entitlement import CURRENCY, MONTHLY_PRICE_MINOR, StaffEntitlement, expiry_reminder, staff_entitlement

PAID_THROUGH = datetime(2032, 2, 29, 18, 30, tzinfo=UTC)
TICK = timedelta(microseconds=1)


def entitlement(role="owner", tenant_active=True, membership_active=True, paid_through=PAID_THROUGH,
                payment_verified=True, now=PAID_THROUGH):
    return staff_entitlement(role=role, tenant_active=tenant_active, membership_active=membership_active,
                             paid_through=paid_through, payment_verified=payment_verified, now=now)


@pytest.mark.parametrize(("now", "expected", "allowed"), [
    (PAID_THROUGH - TICK, StaffEntitlement.ACTIVE, True),
    (PAID_THROUGH, StaffEntitlement.GRACE, True),
    (PAID_THROUGH + timedelta(days=3) - TICK, StaffEntitlement.GRACE, True),
    (PAID_THROUGH + timedelta(days=3), StaffEntitlement.LOCKED, False),
    (PAID_THROUGH + timedelta(days=4), StaffEntitlement.LOCKED, False),
])
def test_exact_utc_boundaries(now, expected, allowed):
    decision = entitlement(now=now)
    assert decision is expected
    assert decision.allows_staff_access is allowed


@pytest.mark.parametrize("role", ["owner", "manager", "receptionist", "counter_staff"])
def test_active_staff_roles_are_eligible(role):
    assert entitlement(role=role).allows_staff_access


@pytest.mark.parametrize("role", ["customer", "admin", None])
def test_paid_tenant_does_not_grant_non_staff_access(role):
    assert entitlement(role=role, now=PAID_THROUGH - TICK) is StaffEntitlement.UNAUTHORIZED


def test_inactive_membership_or_tenant_never_gains_access():
    assert entitlement(tenant_active=False) is StaffEntitlement.UNAUTHORIZED
    assert entitlement(membership_active=False) is StaffEntitlement.UNAUTHORIZED


@pytest.mark.parametrize("facts", [
    {"payment_verified": False},
    {"paid_through": None},
    {"paid_through": PAID_THROUGH.replace(tzinfo=None)},
    {"now": PAID_THROUGH.replace(tzinfo=None)},
    {"paid_through": PAID_THROUGH.astimezone(ZoneInfo("Asia/Kolkata"))},
])
def test_unverified_or_non_utc_inputs_fail_closed(facts):
    decision = entitlement(**facts)
    assert decision is StaffEntitlement.UNVERIFIED
    assert not decision.allows_staff_access


def test_monthly_price_is_rupees_converted_to_minor_units():
    assert (CURRENCY, MONTHLY_PRICE_MINOR) == ("INR", 999 * 100)



@pytest.mark.parametrize(("distance", "expected"), [
    (timedelta(days=7) + TICK, None),
    (timedelta(days=7), 7),
    (timedelta(days=3) + TICK, 7),
    (timedelta(days=3), 3),
    (timedelta(days=1) + TICK, 3),
    (timedelta(days=1), 1),
    (TICK, 1),
    (timedelta(0), None),
    (-timedelta(days=1), None),
    (-timedelta(days=3), None),
])
def test_reminder_returns_only_latest_reached_threshold(distance, expected):
    milestone = expiry_reminder(tenant_active=True, paid_through=PAID_THROUGH,
                                payment_verified=True, now=PAID_THROUGH - distance)
    if expected is None:
        assert milestone is None
    else:
        assert milestone is not None
        assert milestone.days_before == expected
        assert milestone.due_at == PAID_THROUGH - timedelta(days=expected)


def test_reminder_identity_is_stable_per_period_and_milestone():
    def milestone(deadline, days):
        result = expiry_reminder(tenant_active=True, paid_through=deadline,
                                 payment_verified=True, now=deadline - timedelta(days=days))
        assert result is not None
        return result.period_milestone

    assert milestone(PAID_THROUGH, 3) == milestone(PAID_THROUGH, 2)
    assert milestone(PAID_THROUGH, 3) != milestone(PAID_THROUGH, 1)
    assert milestone(PAID_THROUGH, 3) != milestone(PAID_THROUGH + timedelta(days=30), 3)


@pytest.mark.parametrize("facts", [
    {"tenant_active": False},
    {"payment_verified": False},
    {"paid_through": None},
    {"paid_through": PAID_THROUGH.astimezone(ZoneInfo("Asia/Kolkata"))},
    {"now": PAID_THROUGH.replace(tzinfo=None)},
])
def test_reminder_requires_verified_active_utc_period(facts):
    defaults = {"tenant_active": True, "paid_through": PAID_THROUGH,
                "payment_verified": True, "now": PAID_THROUGH - timedelta(days=3)}
    assert expiry_reminder(**(defaults | facts)) is None
