"""Branch and resource validation and collision checks under the tenant row lock."""
from datetime import datetime
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.orm import Session
from sqlalchemy.sql import Select

from .models import BusinessBranch, BusinessResource, ScheduleSlot
from .schemas import ApiSchema


class SlotAssignment(ApiSchema):
    branch_id: UUID | None = None
    resource_id: UUID | None = None


def assignment_active(db: Session, tenant_id: UUID, branch_id: UUID | None,
                      resource_id: UUID | None) -> bool:
    if branch_id is None:
        return resource_id is None
    if db.scalar(select(BusinessBranch.id).where(
        BusinessBranch.tenant_id == tenant_id, BusinessBranch.id == branch_id, BusinessBranch.active,
    )) is None:
        return False
    return resource_id is None or db.scalar(select(BusinessResource.id).where(
        BusinessResource.tenant_id == tenant_id, BusinessResource.branch_id == branch_id,
        BusinessResource.id == resource_id, BusinessResource.active,
    )) is not None


def occupied_slots(tenant_id: UUID, professional_id: UUID, resource_id: UUID | None,
                   start: datetime, end: datetime) -> Select[tuple[ScheduleSlot]]:
    scope = ScheduleSlot.professional_id == professional_id
    if resource_id is not None:
        scope = or_(scope, ScheduleSlot.resource_id == resource_id)
    return select(ScheduleSlot).where(
        ScheduleSlot.tenant_id == tenant_id, scope, ScheduleSlot.starts_at < end, ScheduleSlot.ends_at > start,
    )


def same_slot(slot: ScheduleSlot, professional_id: UUID, service_id: UUID, branch_id: UUID | None,
              resource_id: UUID | None, start: datetime, end: datetime, allocation: str,
              duration: int, buffer: int) -> bool:
    return (
        slot.professional_id == professional_id and slot.service_id == service_id
        and slot.branch_id == branch_id and slot.resource_id == resource_id
        and slot.starts_at == start and slot.ends_at == end and slot.allocation == allocation
        and slot.duration_min == duration and slot.buffer_min == buffer
        and slot.published == (allocation == "appointment")
    )
