"""Manager-authorized, bounded automatic walk-in capacity, used only on dispatch."""
from datetime import datetime
from uuid import UUID

from pydantic import Field
from sqlalchemy import CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .models import Base
from .schemas import ApiSchema, UtcTimestamp
from .slot_assignment import SlotAssignment


class AutoWalkInPolicy(Base):
    __tablename__ = "auto_walk_in_policies"
    __table_args__ = (
        ForeignKeyConstraint(["tenant_id", "session_id"], ["live_queue_sessions.tenant_id", "live_queue_sessions.id"],
                             name="fk_auto_walk_in_session"),
        ForeignKeyConstraint(["tenant_id", "professional_id"],
                             ["schedule_professionals.tenant_id", "schedule_professionals.id"],
                             name="fk_auto_walk_in_professional"),
        ForeignKeyConstraint(["tenant_id", "branch_id"], ["business_branches.tenant_id", "business_branches.id"],
                             name="fk_auto_walk_in_branch"),
        ForeignKeyConstraint(["tenant_id", "branch_id", "resource_id"],
                             ["business_resources.tenant_id", "business_resources.branch_id", "business_resources.id"],
                             name="fk_auto_walk_in_resource"),
        CheckConstraint("resource_id IS NULL OR branch_id IS NOT NULL", name="ck_auto_walk_in_assignment"),
        CheckConstraint("window_end > window_start AND window_end - window_start <= interval '8 hours'",
                        name="ck_auto_walk_in_window"),
        CheckConstraint("budget BETWEEN 1 AND 4 AND used BETWEEN 0 AND budget AND buffer_min BETWEEN 0 AND 120",
                        name="ck_auto_walk_in_budget"),
        CheckConstraint("version > 0", name="ck_auto_walk_in_version"),
    )
    tenant_id: Mapped[UUID] = mapped_column(primary_key=True)
    session_id: Mapped[UUID] = mapped_column(primary_key=True)
    professional_id: Mapped[UUID]
    branch_id: Mapped[UUID | None]
    resource_id: Mapped[UUID | None]
    window_start: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    window_end: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    buffer_min: Mapped[int]
    budget: Mapped[int]
    used: Mapped[int]
    version: Mapped[int]
    approved_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    enabled: Mapped[bool]


class ApproveAutoWalkIn(SlotAssignment):
    professional_id: UUID
    window_start: UtcTimestamp
    window_end: UtcTimestamp
    buffer_min: int = Field(default=10, strict=True, ge=0, le=120)
    budget: int = Field(strict=True, ge=1, le=4)
    expected_version: int = Field(strict=True, ge=0, le=2147483646)


class StopAutoWalkIn(ApiSchema):
    expected_version: int = Field(strict=True, ge=1, le=2147483646)


class AutoWalkInView(ApiSchema):
    version: int
    enabled: bool
    remaining: int
    window_start: UtcTimestamp
    window_end: UtcTimestamp


def auto_policy_view(policy: AutoWalkInPolicy) -> AutoWalkInView:
    return AutoWalkInView(version=policy.version, enabled=policy.enabled, remaining=policy.budget-policy.used,
                          window_start=policy.window_start, window_end=policy.window_end)


def auto_policy_active(policy: AutoWalkInPolicy | None, now: datetime) -> bool:
    return bool(policy is not None and policy.enabled and policy.used < policy.budget
                and policy.window_start <= now < policy.window_end)
