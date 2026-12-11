"""Server-side policy candidate for an owner-only billing path.

It is not a route or a grant. Callers must derive these facts from the
authenticated session and authoritative membership/verification records.
In particular, an enabled business is one not suspended by the platform;
a billing lock must not be represented as a platform suspension.
"""

from dataclasses import dataclass
from uuid import UUID


@dataclass(frozen=True, slots=True)
class VerifiedBillingMembership:
    """Server-derived facts for one verified and MFA-authenticated owner session."""

    account_id: UUID
    tenant_id: UUID
    role: str
    membership_active: bool
    tenant_enabled: bool
    owner_identity_verified: bool
    billing_step_up_verified: bool


def can_manage_subscription(
    *,
    session_account_id: UUID | None,
    target_tenant_id: UUID,
    membership: VerifiedBillingMembership | None,
) -> bool:
    """Allow only same-business owner billing independent of the paid period.

    A future endpoint must validate fresh billing-specific MFA server-side.
    An allowed decision never confers operational access or confirms payment.
    """
    return (
        session_account_id is not None
        and membership is not None
        and membership.account_id == session_account_id
        and membership.tenant_id == target_tenant_id
        and membership.role == "owner"
        and membership.membership_active is True
        and membership.tenant_enabled is True
        and membership.owner_identity_verified is True
        and membership.billing_step_up_verified is True
    )
