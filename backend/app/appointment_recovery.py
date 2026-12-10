"""Read-only recovery candidates for an upcoming confirmed booking.

Authority, capacity, and consent are enforced again by the separate existing
proposal and acceptance mutations. Nothing here holds, moves, or cancels slots.
"""
from collections import defaultdict
from datetime import UTC, datetime, time, timedelta
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import FastAPI, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, aliased

from .appointment_closures import appointment_block_for_slot, window_days
from .appointment_offers import live_offer_for_slot
from .models import BusinessBranch, BusinessResource, Professional, ScheduleBooking, ScheduleSlot, Service, Tenant
from .schedule_disruptions import recovery_disruption_cause
from .schemas import ApiSchema, UtcTimestamp
from .scheduling import ForecastItem, deadline_risk, forecast

RecoveryCause = Literal["delay", "staff_absence", "equipment_failure", "closure", "branch_closure"]
ACTIVE = ("confirmed", "checked_in", "serving")
RELEASED = ("cancelled", "no_show", "skipped")
MAX_CANDIDATES = 80
MAX_ACTIVE_FORECAST_ROWS = 500
HORIZON = timedelta(days=14)


class RecoveryOption(ApiSchema):
    slot_id: UUID
    professional_id: UUID
    professional: str
    branch: str | None
    starts_at: UtcTimestamp
    estimated_finish: UtcTimestamp
    upper_finish: UtcTimestamp
    deadline_risk: str


class RecoveryOptions(ApiSchema):
    booking_id: UUID
    expected_version: int
    options: list[RecoveryOption]


def find_recovery_options(
    db: Session, tenant_id: UUID, actor_id: UUID, booking_id: UUID, cause: RecoveryCause | None, *,
    now: datetime | None = None, limit: int = 5, incident_id: UUID | None = None,
) -> RecoveryOptions:
    """Find bounded same-company/service alternatives; never modify booking state."""
    from .main import ApiError, service_role

    if not 1 <= limit <= 10:
        raise ValueError("Choose between 1 and 10 recovery options.")
    if cause not in {"delay", "staff_absence", "equipment_failure", "closure", "branch_closure"} and (
        cause is not None or incident_id is None
    ):
        raise ValueError("Unknown recovery cause.")
    now = now or datetime.now(UTC)
    if now.utcoffset() is None:
        raise ValueError("Use a timezone-aware current time.")
    if service_role(db, tenant_id, actor_id, lock=False) not in {"owner", "manager", "receptionist"}:
        raise ApiError(403, "PERMISSION_DENIED", "Permission denied.")
    original = db.scalar(select(ScheduleBooking).where(
        ScheduleBooking.tenant_id == tenant_id, ScheduleBooking.id == booking_id))
    if original is None:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
    current = db.scalar(select(ScheduleSlot).where(
        ScheduleSlot.tenant_id == tenant_id, ScheduleSlot.id == original.slot_id))
    if (original.customer_id is None or original.source != "self" or original.status != "confirmed"
            or original.live_queue_token_id is not None or current is None
            or current.allocation != "appointment" or current.starts_at <= now):
        raise ApiError(409, "RESCHEDULE_NOT_ALLOWED", "Only an upcoming customer appointment can receive a proposal.")
    if incident_id is not None:
        recorded = recovery_disruption_cause(db, tenant_id, incident_id, current, now)
        if cause is not None and cause != recorded:
            raise ApiError(409, "DISRUPTION_CHANGED", "This recovery reason no longer matches the disruption.")
        cause = recorded
    if cause == "equipment_failure" and current.resource_id is None:
        raise ApiError(422, "RESOURCE_NOT_ASSIGNED", "The original appointment has no assigned equipment.")

    if cause == "branch_closure" and current.branch_id is None:
        raise ApiError(422, "BRANCH_NOT_ASSIGNED", "The original appointment has no assigned branch.")

    reserved = aliased(ScheduleBooking)
    customer_slot = aliased(ScheduleSlot)
    occupied = select(reserved.id).where(
        reserved.tenant_id == tenant_id, reserved.slot_id == ScheduleSlot.id,
        reserved.status.not_in(RELEASED),
    ).correlate(ScheduleSlot).exists()
    customer_conflict = select(reserved.id).join(customer_slot, (customer_slot.id == reserved.slot_id)
        & (customer_slot.tenant_id == reserved.tenant_id)).where(
        reserved.customer_id == original.customer_id, reserved.id != original.id, reserved.status.in_(ACTIVE),
        customer_slot.starts_at < ScheduleSlot.ends_at, customer_slot.ends_at > ScheduleSlot.starts_at,
    ).correlate(ScheduleSlot).exists()
    # Match the current account-level acceptance invariant. If the group path
    # broadens that invariant, align both paths before exposing a new option.
    query = (select(ScheduleSlot, Professional, BusinessBranch.name)
             .join(Tenant, Tenant.id == ScheduleSlot.tenant_id)
             .join(Service, (Service.id == ScheduleSlot.service_id) & (Service.tenant_id == tenant_id))
             .join(Professional, (Professional.id == ScheduleSlot.professional_id)
                   & (Professional.tenant_id == tenant_id))
             .outerjoin(BusinessBranch, (BusinessBranch.id == ScheduleSlot.branch_id)
                        & (BusinessBranch.tenant_id == tenant_id))
             .outerjoin(BusinessResource, (BusinessResource.id == ScheduleSlot.resource_id)
                        & (BusinessResource.tenant_id == tenant_id)
                        & (BusinessResource.branch_id == ScheduleSlot.branch_id))
             .where(ScheduleSlot.tenant_id == tenant_id, ScheduleSlot.id != current.id,
                    ScheduleSlot.service_id == current.service_id, ScheduleSlot.allocation == "appointment",
                    ScheduleSlot.published, ScheduleSlot.starts_at > now, ScheduleSlot.starts_at <= now + HORIZON,
                    Service.active, Service.mode.in_(("appointment_only", "hybrid")), Professional.active,
                    or_(ScheduleSlot.branch_id.is_(None), BusinessBranch.active),
                    or_(ScheduleSlot.resource_id.is_(None), BusinessResource.active),
                    ~occupied, ~customer_conflict, ~live_offer_for_slot(now), ~appointment_block_for_slot()))
    if original.deadline is not None:
        query = query.where(ScheduleSlot.starts_at < original.deadline)
    if cause == "closure":
        # The reported closure might not yet have been recorded. Conservatively avoid
        # every business-local date touched by the original interval, without changing
        # the actual closure ledger or assuming other branches are safe on that date.
        tenant = db.get(Tenant, tenant_id)
        if tenant is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        zone = ZoneInfo(tenant.timezone)
        first, last = window_days(current.starts_at, current.ends_at, zone)
        start = datetime.combine(first, time.min, zone).astimezone(UTC)
        end = datetime.combine(last + timedelta(days=1), time.min, zone).astimezone(UTC)
        query = query.where(or_(ScheduleSlot.ends_at <= start, ScheduleSlot.starts_at >= end))
    if cause == "branch_closure":
        # Unknown locations are not proof of usable capacity at another branch.
        query = query.where(ScheduleSlot.branch_id.is_not(None), ScheduleSlot.branch_id != current.branch_id)
    if cause == "staff_absence":
        query = query.where(ScheduleSlot.professional_id != current.professional_id)
    if current.resource_id is not None:
        kind = db.scalar(select(BusinessResource.kind).where(
            BusinessResource.tenant_id == tenant_id, BusinessResource.id == current.resource_id,
        ))
        # Do not suggest an unassigned or incompatible resource for a booking
        # which was explicitly made against equipment.
        if kind is None:
            return RecoveryOptions(booking_id=booking_id, expected_version=original.version, options=[])
        query = query.where(BusinessResource.kind == kind)
    if cause == "equipment_failure":
        query = query.where(ScheduleSlot.resource_id != current.resource_id)
    rows = db.execute(query.order_by(ScheduleSlot.starts_at, ScheduleSlot.id).limit(MAX_CANDIDATES)).all()
    if not rows:
        return RecoveryOptions(booking_id=booking_id, expected_version=original.version, options=[])

    workload: dict[UUID, list[ForecastItem]] = defaultdict(list)
    # Scope the slot side to ix_slot_provider_start (tenant, professional, start).
    # Read one extra row and refuse the estimate rather than silently dropping
    # older active reservations, which could make recovery estimates optimistic.
    active_rows = db.execute(
        select(ScheduleBooking, ScheduleSlot).join(
            ScheduleSlot, (ScheduleSlot.tenant_id == ScheduleBooking.tenant_id)
            & (ScheduleSlot.id == ScheduleBooking.slot_id),
        ).where(ScheduleSlot.tenant_id == tenant_id, ScheduleBooking.id != original.id,
                ScheduleBooking.status.in_(ACTIVE),
                ScheduleSlot.professional_id.in_({row[0].professional_id for row in rows}),
                ScheduleSlot.starts_at <= rows[-1][0].starts_at)
        .limit(MAX_ACTIVE_FORECAST_ROWS + 1),
    ).all()
    if len(active_rows) > MAX_ACTIVE_FORECAST_ROWS:
        raise ApiError(503, "RECOVERY_FORECAST_LIMIT",
                       "Too many active reservations to estimate safely. Use manual scheduling or retry later.")
    for booking, slot in active_rows:
        workload[slot.professional_id].append(ForecastItem(
            str(booking.id), slot.starts_at, slot.duration_min, slot.buffer_min, booking.actual_start,
            booking.expected_end,
        ))

    ranked: list[tuple[tuple[int, datetime, float, bool, bool, datetime, UUID], RecoveryOption]] = []
    risks = {"none": 0, "on_track": 0, "tight": 1, "at_risk": 2}
    for slot, professional, branch in rows:
        key = str(slot.id)
        projected = forecast([
            *workload[slot.professional_id], ForecastItem(key, slot.starts_at, slot.duration_min, slot.buffer_min),
        ], now)[key]
        risk = deadline_risk(projected, original.deadline)
        ranking = (
            risks[risk], projected.upper_finish, abs((slot.starts_at - current.starts_at).total_seconds()),
            slot.branch_id != current.branch_id, slot.professional_id != current.professional_id,
            slot.starts_at, slot.id,
        )
        ranked.append((ranking, RecoveryOption(
            slot_id=slot.id, professional_id=professional.id, professional=professional.name, branch=branch,
            starts_at=slot.starts_at, estimated_finish=projected.finish, upper_finish=projected.upper_finish,
            deadline_risk=risk,
        )))
    ranked.sort(key=lambda entry: entry[0])
    return RecoveryOptions(
        booking_id=booking_id, expected_version=original.version, options=[item[1] for item in ranked[:limit]],
    )


def install_appointment_recovery_routes(app: FastAPI) -> None:
    """Mount the staff-only read route alongside existing proposal operations."""
    from .main import Database, Principal, SERVICE_ERRORS, TenantSelector

    @app.get("/api/v1/schedule/reception-bookings/{booking_id}/recovery-options", responses=SERVICE_ERRORS)
    def recovery_options(
        booking_id: UUID, cause: RecoveryCause, user_id: Principal, db: Database, tenant_id: TenantSelector,
        limit: Annotated[int, Query(ge=1, le=10)] = 5, incident_id: UUID | None = None,
    ) -> RecoveryOptions:
        return find_recovery_options(db, tenant_id, user_id, booking_id, cause, limit=limit, incident_id=incident_id)
