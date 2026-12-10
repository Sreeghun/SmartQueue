"""Appointment waitlist intake only; no reservations, priority offers, or contact delivery."""
import hashlib
import re
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import FastAPI, Query, Response
from pydantic import Field, field_validator
from sqlalchemy import Date, and_, case, cast, func, or_, select
from sqlalchemy.orm import Session, load_only

from .models import AppointmentWaitlist, Service, Tenant
from .schemas import ApiSchema

PATH = "/api/v1/appointment-waitlist"
APPOINTMENT_MODES = ("hybrid", "appointment_only")
CUSTOMER_CAP = 5
SERVICE_DAY_CAP = 100
ISO_DAY = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
WaitlistState = Literal["waiting", "cancelled", "expired", "fulfilled"]
ENTRY_COLUMNS = load_only(AppointmentWaitlist.id, AppointmentWaitlist.service_id, AppointmentWaitlist.day,
                          AppointmentWaitlist.status, AppointmentWaitlist.version, raiseload=True)


class WaitlistOption(ApiSchema):
    service_id: UUID
    business: str
    service: str
    timezone: str


class WaitlistOptions(ApiSchema):
    items: list[WaitlistOption]


class JoinWaitlist(ApiSchema):
    service_id: UUID
    day: date

    @field_validator("day", mode="before")
    @classmethod
    def calendar_day(cls, value: object) -> object:
        if not isinstance(value, str) or ISO_DAY.fullmatch(value) is None:
            raise ValueError("Use an ISO calendar day.")
        return value


class CancelWaitlist(ApiSchema):
    expected_version: int = Field(strict=True, ge=1, le=2147483647)


class WaitlistEntry(ApiSchema):
    id: UUID
    service_id: UUID
    business: str
    service: str
    day: date
    status: WaitlistState
    version: int


class WaitlistEntries(ApiSchema):
    items: list[WaitlistEntry]


class MyWaitlistPage(WaitlistEntries):
    next_after: UUID | None


def _today(tenant: Tenant, now: datetime) -> date:
    return now.astimezone(ZoneInfo(tenant.timezone)).date()


def _view(entry: AppointmentWaitlist, business: str, service: str, today: date) -> WaitlistEntry:
    state: WaitlistState = "waiting"
    if entry.status == "cancelled":
        state = "cancelled"
    elif entry.status == "fulfilled":
        state = "fulfilled"
    elif entry.day < today:
        state = "expired"
    return WaitlistEntry(id=entry.id, service_id=entry.service_id, day=entry.day, status=state,
                         version=entry.version, business=business, service=service)


def _user_lock_hash(user_id: UUID) -> str:
    # Stable across API workers and independent of credential rotation.
    return hashlib.sha256(b"winterfell:waitlist-customer:v1:" + user_id.bytes).hexdigest()


def install_appointment_waitlist_routes(app: FastAPI) -> None:
    from .appointment_offers import revoke_waitlist_offers
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, advisory_lock, service_role

    def hidden() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    def tenant_for_change(db: Session, tenant_id: UUID, *, active_only: bool) -> Tenant:
        stmt = select(Tenant).where(Tenant.id == tenant_id)
        if active_only:
            stmt = stmt.where(Tenant.status == "active")
        tenant = db.scalar(stmt.with_for_update(of=Tenant))
        if tenant is None:
            raise hidden()
        return tenant

    @app.get(PATH + "/options", responses=SERVICE_ERRORS)
    def public_waitlist_options(db: Database, limit: Annotated[int, Query(ge=1, le=50)] = 25,
                                after: UUID | None = None, service_id: UUID | None = None) -> WaitlistOptions:
        query = select(Service.id, Tenant.name, Service.name, Tenant.timezone).join(
            Tenant, Tenant.id == Service.tenant_id
        ).where(Tenant.status == "active", Service.active, Service.mode.in_(APPOINTMENT_MODES))
        if after is not None:
            query = query.where(Service.id > after)
        if service_id is not None:
            query = query.where(Service.id == service_id)
        return WaitlistOptions(items=[WaitlistOption(service_id=sid, business=business, service=name, timezone=tz)
            for sid, business, name, tz in db.execute(query.order_by(Service.id).limit(limit))])

    @app.get(PATH, responses=SERVICE_ERRORS)
    def my_waitlist(user_id: Principal, db: Database, response: Response,
                    limit: Annotated[int, Query(ge=1, le=100)] = 100,
                    after: UUID | None = None) -> MyWaitlistPage:
        response.headers["Cache-Control"] = "private, no-store"
        now = datetime.now(UTC)
        today = cast(func.timezone(Tenant.timezone, now), Date)
        priority = case((and_(AppointmentWaitlist.status == "waiting", AppointmentWaitlist.day >= today), 0), else_=1)
        query = select(AppointmentWaitlist, Tenant.name, Service.name, today).options(ENTRY_COLUMNS).join(
            Tenant, Tenant.id == AppointmentWaitlist.tenant_id
        ).join(Service, and_(Service.id == AppointmentWaitlist.service_id,
                             Service.tenant_id == AppointmentWaitlist.tenant_id)
        ).where(AppointmentWaitlist.customer_id == user_id)
        if after is not None:
            anchor = db.execute(select(priority, AppointmentWaitlist.created_at).join(
                Tenant, Tenant.id == AppointmentWaitlist.tenant_id
            ).where(AppointmentWaitlist.id == after, AppointmentWaitlist.customer_id == user_id)).one_or_none()
            if anchor is None:
                raise hidden()
            rank, created_at = anchor
            older = or_(AppointmentWaitlist.created_at < created_at,
                        and_(AppointmentWaitlist.created_at == created_at, AppointmentWaitlist.id < after))
            query = query.where(or_(priority > rank, and_(priority == rank, older)))
        rows = db.execute(query.order_by(
            priority, AppointmentWaitlist.created_at.desc(), AppointmentWaitlist.id.desc()).limit(limit + 1)).all()
        items = [_view(row, business, name, local_day) for row, business, name, local_day in rows[:limit]]
        return MyWaitlistPage(items=items, next_after=items[-1].id if len(rows) > limit else None)

    @app.get(PATH + "/staff", responses=SERVICE_ERRORS)
    def staff_waitlist(service_id: UUID, day: date, user_id: Principal, db: Database, tenant_id: TenantSelector,
                       limit: Annotated[int, Query(ge=1, le=100)] = 100) -> WaitlistEntries:
        if service_role(db, tenant_id, user_id, lock=False) not in {"owner", "manager", "receptionist"}:
            raise ApiError(403, "PERMISSION_DENIED", "Permission denied.")
        tenant = db.get(Tenant, tenant_id)
        service = db.scalar(select(Service).where(Service.id == service_id, Service.tenant_id == tenant_id))
        if tenant is None or service is None:
            raise hidden()
        today = _today(tenant, datetime.now(UTC))
        # Show actionable entries first; canceled history must not obscure the live list.
        query = select(AppointmentWaitlist).options(ENTRY_COLUMNS).where(AppointmentWaitlist.tenant_id == tenant_id,
            AppointmentWaitlist.service_id == service_id, AppointmentWaitlist.day == day).order_by(
            AppointmentWaitlist.status.desc(), AppointmentWaitlist.created_at, AppointmentWaitlist.id).limit(limit)
        return WaitlistEntries(items=[_view(row, tenant.name, service.name, today) for row in db.scalars(query)])

    @app.post(PATH, status_code=201, responses=SERVICE_ERRORS)
    def join_waitlist(payload: JoinWaitlist, user_id: Principal, db: Database) -> WaitlistEntry:
        tenant_id = db.scalar(select(Service.tenant_id).where(Service.id == payload.service_id))
        if tenant_id is None:
            raise hidden()
        tenant = tenant_for_change(db, tenant_id, active_only=True)
        advisory_lock(db, [_user_lock_hash(user_id)])
        service = db.scalar(select(Service).where(Service.id == payload.service_id,
                                                  Service.tenant_id == tenant_id, Service.active))
        if service is None:
            raise hidden()
        now = datetime.now(UTC)
        today = _today(tenant, now)
        if not today <= payload.day <= today + timedelta(days=30):
            raise ApiError(422, "WAITLIST_DAY_OUT_OF_RANGE", "Choose today or a date within the next 30 days.")
        scoped_waiting = (AppointmentWaitlist.tenant_id == tenant_id, AppointmentWaitlist.service_id == service.id,
                          AppointmentWaitlist.day == payload.day, AppointmentWaitlist.status == "waiting")
        previous = db.scalar(select(AppointmentWaitlist).where(*scoped_waiting,
                                                              AppointmentWaitlist.customer_id == user_id))
        if previous is not None:
            return _view(previous, tenant.name, service.name, today)
        if service.mode not in APPOINTMENT_MODES:
            raise ApiError(409, "SERVICE_MODE_CONFLICT", "This service does not accept appointment waitlist requests.")
        user_count = db.scalar(select(func.count()).select_from(AppointmentWaitlist).join(
            Tenant, Tenant.id == AppointmentWaitlist.tenant_id
        ).where(AppointmentWaitlist.customer_id == user_id, AppointmentWaitlist.status == "waiting",
                AppointmentWaitlist.day >= cast(func.timezone(Tenant.timezone, now), Date))) or 0
        if user_count >= CUSTOMER_CAP:
            raise ApiError(409, "WAITLIST_CUSTOMER_LIMIT", "You already have five active waitlist entries.")
        service_count = db.scalar(select(func.count()).select_from(AppointmentWaitlist).where(*scoped_waiting)) or 0
        if service_count >= SERVICE_DAY_CAP:
            raise ApiError(409, "WAITLIST_SERVICE_DAY_LIMIT", "The waitlist is full for this service and date.")
        row = AppointmentWaitlist(id=uuid4(), tenant_id=tenant_id, service_id=service.id, customer_id=user_id,
                                  day=payload.day, status="waiting", version=1)
        db.add(row)
        result = _view(row, tenant.name, service.name, today)
        db.commit()
        return result

    @app.patch(PATH + "/{entry_id}/cancel", responses=SERVICE_ERRORS)
    def cancel_waitlist(entry_id: UUID, payload: CancelWaitlist, user_id: Principal, db: Database) -> WaitlistEntry:
        tenant_id = db.scalar(select(AppointmentWaitlist.tenant_id).where(
            AppointmentWaitlist.id == entry_id, AppointmentWaitlist.customer_id == user_id))
        if tenant_id is None:
            raise hidden()
        tenant = tenant_for_change(db, tenant_id, active_only=False)
        advisory_lock(db, [_user_lock_hash(user_id)])
        row = db.scalar(select(AppointmentWaitlist).where(AppointmentWaitlist.id == entry_id,
            AppointmentWaitlist.customer_id == user_id, AppointmentWaitlist.tenant_id == tenant_id))
        if row is None:
            raise hidden()
        if row.version != payload.expected_version:
            raise ApiError(409, "STALE_VERSION", "Refresh the waitlist before retrying.")
        service = db.scalar(select(Service.name).where(Service.id == row.service_id, Service.tenant_id == tenant_id))
        if service is None:
            raise hidden()
        now = datetime.now(UTC)
        if row.status == "fulfilled":
            raise ApiError(409, "WAITLIST_ALREADY_FULFILLED", "This waitlist entry has already been fulfilled.")
        if row.status != "cancelled":
            revoke_waitlist_offers(db, tenant_id, row.id)
            row.status = "cancelled"
            row.cancelled_at = now
            row.version += 1
        result = _view(row, tenant.name, service, _today(tenant, now))
        db.commit()
        return result
