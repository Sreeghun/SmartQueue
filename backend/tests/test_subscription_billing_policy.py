from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest

from app.subscription_billing_policy import VerifiedBillingMembership, can_manage_subscription
from app.subscription_entitlement import StaffEntitlement, staff_entitlement

OWNER = UUID(int=1)
OTHER = UUID(int=2)
BUSINESS = UUID(int=3)
OTHER_BUSINESS = UUID(int=4)
MEMBERSHIP = VerifiedBillingMembership(OWNER, BUSINESS, "owner", True, True, True, True)
NOW = datetime(2032, 5, 31, 7, 30, tzinfo=UTC)


@pytest.mark.parametrize(("paid_through", "verified", "expected"), [
    (None, False, StaffEntitlement.UNVERIFIED),
    (NOW - timedelta(days=3), True, StaffEntitlement.LOCKED),
    (NOW, True, StaffEntitlement.GRACE),
    (NOW + timedelta(days=1), True, StaffEntitlement.ACTIVE),
])
def test_owner_billing_is_independent_of_paid_workspace_access(paid_through, verified, expected):
    assert can_manage_subscription(session_account_id=OWNER, target_tenant_id=BUSINESS, membership=MEMBERSHIP)
    assert staff_entitlement(
        role="owner", tenant_active=True, membership_active=True,
        paid_through=paid_through, payment_verified=verified, now=NOW,
    ) is expected


@pytest.mark.parametrize("role", ["customer", "manager", "receptionist", "counter_staff", "platform_admin"])
def test_payment_and_elevated_unrelated_role_cannot_manage_other_business_billing(role):
    assert not can_manage_subscription(
        session_account_id=OWNER, target_tenant_id=BUSINESS, membership=replace(MEMBERSHIP, role=role),
    )


@pytest.mark.parametrize("field", [
    "membership_active", "tenant_enabled", "owner_identity_verified", "billing_step_up_verified",
])
def test_each_authorization_gate_is_required(field):
    assert not can_manage_subscription(
        session_account_id=OWNER, target_tenant_id=BUSINESS, membership=replace(MEMBERSHIP, **{field: False}),
    )


@pytest.mark.parametrize(("account", "tenant", "membership"), [
    (None, BUSINESS, MEMBERSHIP),
    (OWNER, BUSINESS, None),
    (OTHER, BUSINESS, MEMBERSHIP),
    (OWNER, OTHER_BUSINESS, MEMBERSHIP),
])
def test_absent_or_mismatched_principal_or_business_fails_closed(account, tenant, membership):
    assert not can_manage_subscription(session_account_id=account, target_tenant_id=tenant, membership=membership)
