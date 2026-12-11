"""Unwired eligibility candidate for a single post-grace appointment lookup.

All facts, except selecting which appointment to look up, must come from
server-owned authentication, booking and reconciled billing records. This
predicate neither authorizes a route nor returns any appointment information.
A prospective caller must validate the current session and normal reception
permission, read only the exact appointment in its own tenant, and audit
the actual read. It must not use this predicate to authorize writes or lists.
"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

from app.subscription_entitlement import GRACE_PERIOD, StaffEntitlement, staff_entitlement

_RECEPTION_ROLES = frozenset({"owner", "manager", "receptionist"})


@dataclass(frozen=True, slots=True)
class ContinuityStaff:
    account_id: UUID
    tenant_id: UUID
    role: str
    membership_active: bool
    reception_authorized: bool


@dataclass(frozen=True, slots=True)
class ContinuityTerm:
    tenant_id: UUID
    tenant_active: bool
    platform_suspended: bool
    payment_verified: bool
    paid_through: datetime | None


@dataclass(frozen=True, slots=True)
class ContinuityAppointment:
    id: UUID
    tenant_id: UUID
    created_at: datetime
    status: str
    allocation: str


def allows_continuity_lookup(
    *,
    session_account_id: UUID | None,
    tenant_id: UUID,
    appointment_id: UUID,
    staff: ContinuityStaff | None,
    term: ContinuityTerm | None,
    appointment: ContinuityAppointment | None,
    now: datetime,
) -> bool:
    """Allow only an exact, already-confirmed booking created before grace ends."""
    if (
        session_account_id is None or staff is None or term is None or appointment is None
        or staff.account_id != session_account_id
        or not (tenant_id == staff.tenant_id == term.tenant_id == appointment.tenant_id)
        or appointment.id != appointment_id
        or staff.role not in _RECEPTION_ROLES
        or staff.reception_authorized is not True or staff.membership_active is not True
        or term.tenant_active is not True or term.platform_suspended is not False
        or term.payment_verified is not True or term.paid_through is None
        or appointment.status != "confirmed" or appointment.allocation != "appointment"
        or appointment.created_at.utcoffset() != timedelta(0)
    ):
        return False

    if staff_entitlement(
        role=staff.role,
        tenant_active=term.tenant_active,
        membership_active=staff.membership_active,
        paid_through=term.paid_through,
        payment_verified=term.payment_verified,
        now=now,
    ) is not StaffEntitlement.LOCKED:
        return False

    # Compare elapsed UTC time instead of adding a duration to the paid-through
    # instant. This also excludes equality at the cutoff.
    return appointment.created_at.astimezone(UTC) - term.paid_through.astimezone(UTC) < GRACE_PERIOD
