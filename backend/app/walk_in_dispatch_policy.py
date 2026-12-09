"""Read-only guidance for the FIFO head. Never authorizes a dispatch."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from sqlalchemy import Select, exists, select
from sqlalchemy.orm import Session

from .models import (
    BusinessBranch, BusinessResource, CounterAssignment, Membership, Professional,
    ScheduleBooking, ScheduleSlot, Service, ServiceCounter,
)
from .schemas import ApiSchema, UtcTimestamp

ACTIVE = ("confirmed", "checked_in", "serving")
RELEASED = ("cancelled", "no_show", "skipped")
GuidanceState = Literal[
    "queue_not_open", "no_waiting", "service_unavailable",
    "no_free_staffed_counter", "no_eligible_reserve", "reserve_available",
]


class DispatchGuidance(ApiSchema):
    state: GuidanceState
    earliest_reserve_at: UtcTimestamp | None = None


def available_walk_in_reserves(tenant_id: UUID, service_id: UUID, now: datetime, day_end: datetime
                               ) -> Select[tuple[UUID, str, datetime]]:
    return select(ScheduleSlot.id, Professional.name, ScheduleSlot.starts_at).join(
        Professional, (Professional.tenant_id == tenant_id) & (Professional.id == ScheduleSlot.professional_id)
    ).join(Service, (Service.tenant_id == tenant_id) & (Service.id == ScheduleSlot.service_id)).where(
        ScheduleSlot.tenant_id == tenant_id, ScheduleSlot.service_id == service_id,
        ScheduleSlot.allocation == "walk_in", ScheduleSlot.starts_at > now, ScheduleSlot.starts_at < day_end,
        Professional.active, Service.active, Service.mode.in_(("hybrid", "queue_only")),
        (ScheduleSlot.branch_id.is_(None) | exists().where(
            BusinessBranch.tenant_id == ScheduleSlot.tenant_id,
            BusinessBranch.id == ScheduleSlot.branch_id, BusinessBranch.active,
        )),
        (ScheduleSlot.resource_id.is_(None) | exists().where(
            BusinessResource.tenant_id == ScheduleSlot.tenant_id,
            BusinessResource.branch_id == ScheduleSlot.branch_id,
            BusinessResource.id == ScheduleSlot.resource_id, BusinessResource.active,
        )),
        ~exists().where(ScheduleBooking.tenant_id == tenant_id,
            ScheduleBooking.slot_id == ScheduleSlot.id,
            ScheduleBooking.status.not_in(RELEASED))).order_by(ScheduleSlot.starts_at, ScheduleSlot.id)


def dispatch_guidance(db: Session, tenant_id: UUID, service_id: UUID, *,
                      queue_status: str, has_waiting: bool, now: datetime, day_end: datetime) -> DispatchGuidance:
    if queue_status != "open":
        return DispatchGuidance(state="queue_not_open")
    if not has_waiting:
        return DispatchGuidance(state="no_waiting")

    service_allows_queue = exists().where(Service.id == service_id, Service.tenant_id == tenant_id,
                                          Service.active, Service.mode.in_(("hybrid", "queue_only")))
    free_staffed_counter = exists(select(ServiceCounter.id).join(
        CounterAssignment, (CounterAssignment.tenant_id == ServiceCounter.tenant_id)
        & (CounterAssignment.counter_id == ServiceCounter.id),
    ).join(Membership, (Membership.tenant_id == CounterAssignment.tenant_id)
           & (Membership.user_id == CounterAssignment.user_id)).where(
               ServiceCounter.tenant_id == tenant_id, ServiceCounter.service_id == service_id,
               Membership.status == "active", ~exists().where(
                   ScheduleBooking.tenant_id == ServiceCounter.tenant_id,
                   ScheduleBooking.counter_id == ServiceCounter.id, ScheduleBooking.status.in_(ACTIVE)),
           ))
    earliest = available_walk_in_reserves(tenant_id, service_id, now, day_end).with_only_columns(
        ScheduleSlot.starts_at).limit(1).scalar_subquery()
    enabled, free, starts_at = db.execute(select(service_allows_queue, free_staffed_counter, earliest)).one()
    if not enabled:
        return DispatchGuidance(state="service_unavailable")
    if not free:
        return DispatchGuidance(state="no_free_staffed_counter")
    if starts_at is None:
        return DispatchGuidance(state="no_eligible_reserve")
    return DispatchGuidance(state="reserve_available", earliest_reserve_at=starts_at)
