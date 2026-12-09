"""Tenant-scoped appointment closures; existing bookings are never modified."""
from datetime import UTC, date, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import FastAPI
from sqlalchemy import Date, cast, func, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement
from sqlalchemy.sql.selectable import Exists

from .models import AppointmentClosure, ScheduleSlot, Tenant
from .schedule_disruptions import disruption_block_for_slot
from .schemas import ApiSchema
from .staff_api import audit

PATH = "/api/v1/schedule/appointment-closures"
HORIZON = 366
TICK = timedelta(microseconds=1)


class ClosureInput(ApiSchema):
    day: date


class ClosureView(ApiSchema):
    day: date
    closed: bool


class ClosureList(ApiSchema):
    days: list[date]
    timezone: str


def window_days(start: datetime, end: datetime, tz: ZoneInfo) -> tuple[date, date]:
    return start.astimezone(tz).date(), (end - TICK).astimezone(tz).date()


def closure_days(db: Session, tenant_id: UUID, first: date, last: date) -> set[date]:
    return set(db.scalars(select(AppointmentClosure.day).where(
        AppointmentClosure.tenant_id == tenant_id, AppointmentClosure.day.between(first, last))))


def hits_closure(start: datetime, end: datetime, tz: ZoneInfo, closed_days: set[date]) -> bool:
    if not closed_days:
        return False
    first, last = window_days(start, end, tz)
    return any(first <= day <= last for day in closed_days)


def appointment_closed(db: Session, tenant: Tenant, start: datetime, end: datetime) -> bool:
    first, last = window_days(start, end, ZoneInfo(tenant.timezone))
    return bool(closure_days(db, tenant.id, first, last))


def closure_for_slot() -> Exists:
    first = cast(func.timezone(Tenant.timezone, ScheduleSlot.starts_at), Date)
    last = cast(func.timezone(Tenant.timezone, ScheduleSlot.ends_at - TICK), Date)
    return select(AppointmentClosure.day).where(
        AppointmentClosure.tenant_id == ScheduleSlot.tenant_id,
        AppointmentClosure.day.between(first, last),
    ).correlate(Tenant, ScheduleSlot).exists()


def appointment_block_for_slot() -> ColumnElement[bool]:
    return or_(closure_for_slot(), disruption_block_for_slot())


def install_appointment_closure_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    def authorized(db: Session, tenant_id: UUID, user_id: UUID, *, lock: bool) -> Tenant:
        if service_role(db, tenant_id, user_id, lock=lock) not in {"owner", "manager"}:
            raise ApiError(403, "PERMISSION_DENIED", "Only managers and owners may set appointment closures.")
        tenant = db.get(Tenant, tenant_id)
        assert tenant is not None
        return tenant

    @app.get(PATH, responses=SERVICE_ERRORS)
    def closures(user_id: Principal, db: Database, tenant_id: TenantSelector) -> ClosureList:
        tenant = authorized(db, tenant_id, user_id, lock=False)
        today = datetime.now(UTC).astimezone(ZoneInfo(tenant.timezone)).date()
        return ClosureList(days=sorted(closure_days(db, tenant_id, today, today + timedelta(days=HORIZON))),
                           timezone=tenant.timezone)

    @app.put(PATH, responses=SERVICE_ERRORS)
    def close_date(payload: ClosureInput, user_id: Principal, db: Database, tenant_id: TenantSelector) -> ClosureView:
        tenant = authorized(db, tenant_id, user_id, lock=True)
        today = datetime.now(UTC).astimezone(ZoneInfo(tenant.timezone)).date()
        if not today <= payload.day <= today + timedelta(days=HORIZON):
            raise ApiError(422, "INVALID_CLOSURE_DATE", "Select today or a date within the next year.")
        if db.get(AppointmentClosure, (tenant_id, payload.day)) is None:
            db.add(AppointmentClosure(tenant_id=tenant_id, day=payload.day))
            audit(db, tenant_id, user_id, "appointment_date_closed", tenant_id, {"day": payload.day.isoformat()})
        db.commit()
        return ClosureView(day=payload.day, closed=True)

    @app.delete(PATH + "/{day}", responses=SERVICE_ERRORS)
    def reopen_date(day: date, user_id: Principal, db: Database, tenant_id: TenantSelector) -> ClosureView:
        authorized(db, tenant_id, user_id, lock=True)
        row = db.get(AppointmentClosure, (tenant_id, day))
        if row is not None:
            db.delete(row)
            audit(db, tenant_id, user_id, "appointment_date_reopened", tenant_id, {"day": day.isoformat()})
        db.commit()
        return ClosureView(day=day, closed=False)
