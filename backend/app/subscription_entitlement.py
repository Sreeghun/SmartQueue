"""Provider-independent policy for access to subscription-gated staff features.

Callers must supply server-owned membership and tenant facts and a paid-through
value from verified, reconciled billing records. This module does not verify a
payment, change a subscription, or gate any existing route.
"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from enum import StrEnum

MONTHLY_PRICE_MINOR = 99_900
CURRENCY = "INR"
GRACE_PERIOD = timedelta(days=3)
REMINDER_DAYS = (1, 3, 7)
_STAFF_ROLES = frozenset({"owner", "manager", "receptionist", "counter_staff"})


class StaffEntitlement(StrEnum):
    UNAUTHORIZED = "unauthorized"
    UNVERIFIED = "unverified"
    ACTIVE = "active"
    GRACE = "grace"
    LOCKED = "locked"

    @property
    def allows_staff_access(self) -> bool:
        return self in (StaffEntitlement.ACTIVE, StaffEntitlement.GRACE)


def staff_entitlement(
    *,
    role: str | None,
    tenant_active: bool,
    membership_active: bool,
    paid_through: datetime | None,
    payment_verified: bool,
    now: datetime,
) -> StaffEntitlement:
    """Apply an exclusive paid-through instant and an exclusive grace end."""
    if tenant_active is not True or membership_active is not True or role not in _STAFF_ROLES:
        return StaffEntitlement.UNAUTHORIZED
    if (payment_verified is not True or paid_through is None
            or paid_through.utcoffset() != timedelta(0) or now.utcoffset() != timedelta(0)):
        return StaffEntitlement.UNVERIFIED
    # Compare UTC instants, not local dates or civil-time arithmetic. The
    # difference avoids overflowing while adding a grace period to a date.
    elapsed = now.astimezone(UTC) - paid_through.astimezone(UTC)
    if elapsed < timedelta(0):
        return StaffEntitlement.ACTIVE
    if elapsed < GRACE_PERIOD:
        return StaffEntitlement.GRACE
    return StaffEntitlement.LOCKED


@dataclass(frozen=True)
class ExpiryReminder:
    paid_through: datetime
    days_before: int
    due_at: datetime

    @property
    def period_milestone(self) -> str:
        """Stable identity within one tenant; persisted delivery must scope it by tenant."""
        return f"{self.paid_through.isoformat(timespec='microseconds')}/{self.days_before}d"


def expiry_reminder(
    *,
    tenant_active: bool,
    paid_through: datetime | None,
    payment_verified: bool,
    now: datetime,
) -> ExpiryReminder | None:
    """Return only the latest reached threshold for an active verified period."""
    if (tenant_active is not True or payment_verified is not True or paid_through is None
            or paid_through.utcoffset() != timedelta(0) or now.utcoffset() != timedelta(0)):
        return None
    deadline = paid_through.astimezone(UTC)
    remaining = deadline - now.astimezone(UTC)
    if remaining <= timedelta(0):
        return None
    for days in REMINDER_DAYS:
        offset = timedelta(days=days)
        if remaining <= offset:
            try:
                due_at = deadline - offset
            except OverflowError:
                return None
            return ExpiryReminder(deadline, days, due_at)
    return None
