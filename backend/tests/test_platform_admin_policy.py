from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from app.platform_admin_policy import (
    AuthenticatedAccount,
    PlatformAction,
    VerifiedPlatformGrant,
    VerifiedPlatformStepUp,
    platform_action_allowed,
)

NOW = datetime(2032, 12, 9, tzinfo=UTC)
PRINCIPAL = AuthenticatedAccount(uuid4(), uuid4())
BUSINESS_ID = uuid4()
ACTION = PlatformAction.DECIDE_VERIFICATION
GRANT = VerifiedPlatformGrant(uuid4(), PRINCIPAL.account_id, 1, True, frozenset({ACTION}))
STEP = VerifiedPlatformStepUp(PRINCIPAL, GRANT.grant_id, GRANT.version, ACTION, BUSINESS_ID,
                              NOW - timedelta(minutes=1), NOW + timedelta(minutes=1), False)


def allowed(**overrides):
    facts = {
        "principal": PRINCIPAL, "grant": GRANT, "action": ACTION, "now": NOW,
        "business_id": BUSINESS_ID, "actor_affiliated": False, "step_up": STEP,
    }
    return platform_action_allowed(**(facts | overrides))


@pytest.mark.parametrize("change", [
    {"principal": None},
    {"grant": None},
    {"grant": replace(GRANT, active=False)},
    {"grant": replace(GRANT, account_id=uuid4())},
    {"grant": replace(GRANT, grant_id=uuid4())},
    {"grant": replace(GRANT, version=2)},
    {"actor_affiliated": None},
    {"actor_affiliated": True},
    {"business_id": None},
    {"business_id": uuid4()},
    {"step_up": None},
    {"step_up": replace(STEP, consumed=True)},
    {"step_up": replace(STEP, principal=replace(PRINCIPAL, session_id=uuid4()))},
    {"step_up": replace(STEP, action=PlatformAction.MANAGE_BUSINESS_ACCESS)},
    {"now": STEP.expires_at},
    {"now": STEP.verified_at - timedelta(microseconds=1)},
    {"now": NOW.replace(tzinfo=None)},
])
def test_mutation_denies_missing_mismatched_or_stale_authority(change):
    assert not allowed(**change)


def test_verification_and_business_access_require_separate_authority():
    assert allowed()
    assert allowed(now=STEP.verified_at)
    manage = PlatformAction.MANAGE_BUSINESS_ACCESS
    assert not allowed(action=manage)
    access_grant = replace(GRANT, actions=frozenset({manage}))
    assert not allowed(action=manage, grant=access_grant)
    assert not allowed(action=manage, grant=access_grant, step_up=replace(STEP, action=manage), actor_affiliated=True)
    assert allowed(action=manage, grant=access_grant, step_up=replace(STEP, action=manage))


@pytest.mark.parametrize("read", [
    PlatformAction.COUNT_REGISTERED_BUSINESSES, PlatformAction.READ_ONBOARDING, PlatformAction.READ_PLATFORM_AUDIT,
    PlatformAction.READ_SUBSCRIPTION_STATUS,
])
def test_read_grants_are_independent_and_cannot_authorize_mutation(read):
    minimal = replace(GRANT, actions=frozenset({read}))
    assert allowed(action=read, grant=minimal, step_up=None, business_id=None, actor_affiliated=None)
    assert not allowed(grant=minimal)
    assert all(not allowed(action=other, grant=minimal) for other in PlatformAction if other is not read)
