"""Policy for a future platform administrator, not a tenant or test reviewer.

Callers must load current platform grants and business affiliations server-side.
Step-up facts must come from a verified challenge; the mutation must atomically
consume that challenge and write an audit record. This module itself trusts no
HTTP payload, writes no records, and grants no business or billing access.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from uuid import UUID


class PlatformAction(StrEnum):
    COUNT_REGISTERED_BUSINESSES = "count_registered_businesses"
    READ_ONBOARDING = "read_onboarding"
    DECIDE_VERIFICATION = "decide_verification"
    MANAGE_BUSINESS_ACCESS = "manage_business_access"
    READ_SUBSCRIPTION_STATUS = "read_subscription_status"
    READ_PLATFORM_AUDIT = "read_platform_audit"


_MUTATIONS = frozenset({PlatformAction.DECIDE_VERIFICATION, PlatformAction.MANAGE_BUSINESS_ACCESS})


@dataclass(frozen=True)
class AuthenticatedAccount:
    account_id: UUID
    session_id: UUID


@dataclass(frozen=True)
class VerifiedPlatformGrant:
    grant_id: UUID
    account_id: UUID
    version: int
    active: bool
    actions: frozenset[PlatformAction]


@dataclass(frozen=True)
class VerifiedPlatformStepUp:
    principal: AuthenticatedAccount
    grant_id: UUID
    grant_version: int
    action: PlatformAction
    business_id: UUID
    verified_at: datetime
    expires_at: datetime
    consumed: bool


def platform_action_allowed(
    *,
    principal: AuthenticatedAccount | None,
    grant: VerifiedPlatformGrant | None,
    action: PlatformAction,
    now: datetime,
    business_id: UUID | None = None,
    actor_affiliated: bool | None = None,
    step_up: VerifiedPlatformStepUp | None = None,
) -> bool:
    if (not isinstance(action, PlatformAction)
            or principal is None or grant is None or grant.active is not True
            or grant.account_id != principal.account_id or action not in grant.actions):
        return False
    if action not in _MUTATIONS:
        return True
    if (business_id is None or actor_affiliated is not False or step_up is None
            or step_up.consumed is not False or step_up.principal != principal
            or step_up.grant_id != grant.grant_id or step_up.grant_version != grant.version
            or step_up.action is not action or step_up.business_id != business_id):
        return False
    if any(stamp.utcoffset() != timedelta(0) for stamp in (now, step_up.verified_at, step_up.expires_at)):
        return False
    return step_up.verified_at <= now < step_up.expires_at
