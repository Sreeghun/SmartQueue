"""Private disruption records; block new appointments only with explicit staff opt-in."""
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import FastAPI, Query
from pydantic import ConfigDict, StrictBool, model_validator
from sqlalchemy import CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, Index, String, false, func, or_, select, text
from sqlalchemy.orm import Mapped, Session, mapped_column
from sqlalchemy.sql.selectable import Exists

from .models import Base, BusinessBranch, BusinessResource, CreatedAt, Professional, ScheduleBooking, ScheduleSlot
from .schemas import ApiSchema, UtcTimestamp
from .staff_api import audit

PATH = "/api/v1/schedule/disruptions"
Cause = Literal["branch_closure", "staff_absence", "equipment_failure"]
SUBJECT_RULE = (
    "(cause = 'branch_closure' AND branch_id IS NOT NULL AND professional_id IS NULL AND resource_id IS NULL) OR "
    "(cause = 'staff_absence' AND branch_id IS NULL AND professional_id IS NOT NULL AND resource_id IS NULL) OR "
    "(cause = 'equipment_failure' AND branch_id IS NOT NULL AND professional_id IS NULL AND resource_id IS NOT NULL)"
)


class ScheduleDisruption(CreatedAt, Base):
    __tablename__ = "schedule_disruptions"
    __table_args__ = (
        ForeignKeyConstraint(["tenant_id", "branch_id"], ["business_branches.tenant_id", "business_branches.id"],
                             name="fk_disruption_branch"),
        ForeignKeyConstraint(["tenant_id", "professional_id"],
                             ["schedule_professionals.tenant_id", "schedule_professionals.id"],
                             name="fk_disruption_professional"),
        ForeignKeyConstraint(["tenant_id", "branch_id", "resource_id"],
                             ["business_resources.tenant_id", "business_resources.branch_id", "business_resources.id"],
                             name="fk_disruption_resource"),
        CheckConstraint(SUBJECT_RULE, name="ck_disruption_subject"),
        CheckConstraint("end_at > start_at AND end_at - start_at <= interval '168 hours'",
                        name="ck_disruption_interval"),
        Index("ix_disruption_tenant_start", "tenant_id", "start_at", "id"),
        Index("ix_disruption_active_block", "tenant_id", "start_at",
              postgresql_where=text("blocks_appointments AND resolved_at IS NULL")),
    )
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"), primary_key=True)
    id: Mapped[UUID] = mapped_column(primary_key=True)
    cause: Mapped[str] = mapped_column(String(24))
    branch_id: Mapped[UUID | None]
    professional_id: Mapped[UUID | None]
    resource_id: Mapped[UUID | None]
    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    end_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    blocks_appointments: Mapped[bool] = mapped_column(server_default=false())


def disruption_block_for_slot() -> Exists:
    # Select the exact affected assignment; an equipment issue does not close its branch.
    row, slot = ScheduleDisruption, ScheduleSlot
    return select(row.id).where(
        row.tenant_id == slot.tenant_id, row.blocks_appointments, row.resolved_at.is_(None),
        row.start_at < slot.ends_at, row.end_at > slot.starts_at,
        or_(
            (row.cause == "branch_closure") & (row.branch_id == slot.branch_id),
            (row.cause == "staff_absence") & (row.professional_id == slot.professional_id),
            (row.cause == "equipment_failure") & (row.branch_id == slot.branch_id)
            & (row.resource_id == slot.resource_id),
        ),
    ).correlate(slot).exists()


def recovery_disruption_cause(db: Session, tenant_id: UUID, incident_id: UUID,
                              slot: ScheduleSlot, now: datetime) -> Cause:
    from .main import ApiError

    row = db.get(ScheduleDisruption, (tenant_id, incident_id))
    if row is None:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
    if (slot.tenant_id == tenant_id and row.resolved_at is None and row.end_at > now
            and row.start_at < slot.ends_at and row.end_at > slot.starts_at):
        if row.cause == "branch_closure" and row.branch_id == slot.branch_id:
            return "branch_closure"
        if row.cause == "staff_absence" and row.professional_id == slot.professional_id:
            return "staff_absence"
        if row.cause == "equipment_failure" and row.branch_id == slot.branch_id and row.resource_id == slot.resource_id:
            return "equipment_failure"
    raise ApiError(409, "DISRUPTION_CHANGED", "This disruption no longer applies to the appointment.")


class NewDisruption(ApiSchema):
    cause: Cause
    branch_id: UUID | None = None
    professional_id: UUID | None = None
    resource_id: UUID | None = None
    start_at: UtcTimestamp
    end_at: UtcTimestamp
    blocks_appointments: StrictBool = False

    @model_validator(mode="after")
    def validate_disruption(self) -> "NewDisruption":
        expected = {"branch_closure": (True, False, False), "staff_absence": (False, True, False),
                    "equipment_failure": (True, False, True)}[self.cause]
        if tuple(value is not None for value in (self.branch_id, self.professional_id, self.resource_id)) != expected:
            raise ValueError("Provide only the subject fields required for this cause.")
        try:
            self.start_at = self.start_at.astimezone(UTC)
            self.end_at = self.end_at.astimezone(UTC)
        except OverflowError as exc:
            raise ValueError("Use a supported scheduling date.") from exc
        if not timedelta(0) < self.end_at - self.start_at <= timedelta(days=7):
            raise ValueError("The disruption interval must be positive and at most seven days.")
        return self


class DisruptionView(NewDisruption):
    model_config = ConfigDict(extra="forbid", from_attributes=True)
    id: UUID
    subject_label: str
    created_at: UtcTimestamp
    resolved_at: UtcTimestamp | None


class DisruptionPage(ApiSchema):
    items: list[DisruptionView]
    has_more: bool


class AffectedAppointment(ApiSchema):
    booking_id: UUID
    token_number: int
    starts_at: UtcTimestamp
    ends_at: UtcTimestamp


class DisruptionImpact(ApiSchema):
    appointments: list[AffectedAppointment]
    has_more: bool


Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0, le=10000)]


def install_disruption_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    def authorize(db: Session, tenant_id: UUID, user_id: UUID, *, write: bool = False) -> None:
        roles = {"owner", "manager"} if write else {"owner", "manager", "receptionist"}
        if service_role(db, tenant_id, user_id, lock=write) not in roles:
            raise ApiError(403, "PERMISSION_DENIED", "Permission denied.")

    def missing() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    item = ScheduleDisruption
    display_query = select(
        item, func.coalesce(BusinessResource.name, Professional.name, BusinessBranch.name),
    ).outerjoin(
        BusinessBranch, (BusinessBranch.tenant_id == item.tenant_id) & (BusinessBranch.id == item.branch_id),
    ).outerjoin(
        Professional, (Professional.tenant_id == item.tenant_id) & (Professional.id == item.professional_id),
    ).outerjoin(
        BusinessResource, (BusinessResource.tenant_id == item.tenant_id)
        & (BusinessResource.branch_id == item.branch_id) & (BusinessResource.id == item.resource_id),
    )

    def fields(row: ScheduleDisruption) -> NewDisruption:
        return NewDisruption.model_validate(row, from_attributes=True)

    def view(row: ScheduleDisruption, subject_label: str | None) -> DisruptionView:
        return DisruptionView(subject_label=subject_label or "Recorded subject", id=row.id, created_at=row.created_at,
                              resolved_at=row.resolved_at, **fields(row).model_dump())

    def current_view(db: Session, row: ScheduleDisruption) -> DisruptionView:
        label = db.execute(display_query.where(
            item.tenant_id == row.tenant_id, item.id == row.id,
        )).one()[1]
        return view(row, label)

    @app.get(PATH, responses=SERVICE_ERRORS)
    def list_disruptions(user_id: Principal, db: Database, tenant_id: TenantSelector, *,
                         include_resolved: bool = False, limit: Limit = 50, offset: Offset = 0) -> DisruptionPage:
        authorize(db, tenant_id, user_id)
        query = display_query.where(item.tenant_id == tenant_id)
        if not include_resolved:
            query = query.where(item.resolved_at.is_(None))
        rows = list(db.execute(query.order_by(item.start_at.desc(), item.id.desc()).offset(offset).limit(limit + 1)))
        return DisruptionPage(items=[view(row, label) for row, label in rows[:limit]],
                              has_more=len(rows) > limit)

    @app.put(PATH + "/{incident_id}", responses=SERVICE_ERRORS)
    def record_disruption(incident_id: UUID, payload: NewDisruption, user_id: Principal,
                          db: Database, tenant_id: TenantSelector) -> DisruptionView:
        authorize(db, tenant_id, user_id, write=True)
        row = db.get(ScheduleDisruption, (tenant_id, incident_id))
        if row is not None:
            if fields(row) != payload:
                raise ApiError(409, "DISRUPTION_ID_CONFLICT", "This disruption reference already has other details.")
            return current_view(db, row)

        now = datetime.now(UTC)
        if payload.end_at <= now or not now - timedelta(days=7) <= payload.start_at <= now + timedelta(days=366):
            raise ApiError(422, "INVALID_DISRUPTION_WINDOW", "Record a current or upcoming disruption.")
        if payload.branch_id is not None and db.scalar(select(BusinessBranch.id).where(
            BusinessBranch.tenant_id == tenant_id, BusinessBranch.id == payload.branch_id, BusinessBranch.active,
        )) is None:
            raise missing()
        if payload.professional_id is not None and db.scalar(select(Professional.id).where(
            Professional.tenant_id == tenant_id, Professional.id == payload.professional_id, Professional.active,
        )) is None:
            raise missing()
        if payload.resource_id is not None and db.scalar(select(BusinessResource.id).where(
            BusinessResource.tenant_id == tenant_id, BusinessResource.id == payload.resource_id,
            BusinessResource.branch_id == payload.branch_id, BusinessResource.active,
        )) is None:
            raise missing()

        row = ScheduleDisruption(tenant_id=tenant_id, id=incident_id, **payload.model_dump())
        db.add(row)
        audit(db, tenant_id, user_id, "disruption_recorded", incident_id, {"cause": payload.cause,
                "blocks_appointments": payload.blocks_appointments})
        db.flush()
        result = current_view(db, row)
        db.commit()
        return result

    @app.put(PATH + "/{incident_id}/resolve", responses=SERVICE_ERRORS)
    def resolve_disruption(incident_id: UUID, user_id: Principal, db: Database,
                           tenant_id: TenantSelector) -> DisruptionView:
        authorize(db, tenant_id, user_id, write=True)
        row = db.get(ScheduleDisruption, (tenant_id, incident_id))
        if row is None:
            raise missing()
        if row.resolved_at is None:
            row.resolved_at = datetime.now(UTC)
            audit(db, tenant_id, user_id, "disruption_resolved", incident_id, {"cause": row.cause,
                    "blocks_appointments": row.blocks_appointments})
        result = current_view(db, row)
        db.commit()
        return result

    @app.get(PATH + "/{incident_id}/impact", responses=SERVICE_ERRORS)
    def disruption_impact(incident_id: UUID, user_id: Principal, db: Database, tenant_id: TenantSelector, *,
                          limit: Limit = 50, offset: Offset = 0) -> DisruptionImpact:
        authorize(db, tenant_id, user_id)
        row = db.get(ScheduleDisruption, (tenant_id, incident_id))
        if row is None:
            raise missing()
        slot, booking = ScheduleSlot, ScheduleBooking
        query = select(booking.id, booking.token_number, slot.starts_at, slot.ends_at).join(
            slot, (slot.tenant_id == booking.tenant_id) & (slot.id == booking.slot_id),
        ).where(booking.tenant_id == tenant_id, booking.status == "confirmed", slot.allocation == "appointment",
                slot.starts_at < row.end_at, slot.ends_at > row.start_at)
        if row.branch_id is not None:
            query = query.where(slot.branch_id == row.branch_id)
        if row.professional_id is not None:
            query = query.where(slot.professional_id == row.professional_id)
        if row.resource_id is not None:
            query = query.where(slot.resource_id == row.resource_id)
        hits = list(db.execute(query.order_by(slot.starts_at, booking.id).offset(offset).limit(limit + 1)))
        return DisruptionImpact(appointments=[
            AffectedAppointment(booking_id=booking_id, token_number=number, starts_at=start, ends_at=end)
            for booking_id, number, start, end in hits[:limit]
        ], has_more=len(hits) > limit)
