"""Issue and release private, expiring appointment holds without booking a slot."""
import hashlib
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal, cast
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import FastAPI, Header, Query
from pydantic import Field, field_serializer
from sqlalchemy import and_, case, exists, func, select, tuple_, update
from sqlalchemy.orm import Session, aliased
from sqlalchemy.sql.selectable import Exists

from .appointment_closures import appointment_block_for_slot
from .appointment_waitlist_api import APPOINTMENT_MODES, PATH, _user_lock_hash
from .mobile_push import stage_push
from .models import (
    AppointmentOffer, AppointmentWaitlist, BusinessBranch, Professional, ScheduleBooking, ScheduleSlot, Service, Tenant,
)
from .schemas import ApiSchema
from .staff_api import audit
from .slot_assignment import assignment_active

OFFER_MINUTES = 15
REOFFER_RETRY_MINUTES = 15
REOFFER_ROLES = {"owner", "manager"}
ISSUING_ROLES = REOFFER_ROLES | {"receptionist"}
OfferStatus = Literal["offered", "accepted", "declined", "revoked", "expired"]
IssueKey = Annotated[str, Header(alias="Idempotency-Key", min_length=1, max_length=128)]


class IssueOffer(ApiSchema):
    slot_id: UUID
    auto_reoffer: bool = Field(default=False, strict=True)


class OfferVersion(ApiSchema):
    expected_version: int = Field(strict=True, ge=1, le=2147483647)


class OfferView(ApiSchema):
    id: UUID
    slot_id: UUID
    service_id: UUID
    business: str
    branch_name: str | None = None
    service: str
    starts_at: datetime
    timezone: str
    expires_at: datetime
    status: OfferStatus
    version: int

    @field_serializer("starts_at", "expires_at", when_used="json")
    def utc_timestamp(self, value: datetime) -> datetime:
        return value.astimezone(UTC)


class StaffOfferStatus(ApiSchema):
    status: OfferStatus
    replacement_status: OfferStatus | None = None


TerminalOfferStatus = Literal["accepted", "declined", "revoked", "expired"]


class StaffHistoricalOffer(ApiSchema):
    offer_id: UUID
    service: str
    branch_name: str | None
    starts_at: datetime
    expires_at: datetime
    status: TerminalOfferStatus
    replacement_status: OfferStatus | None = None

    @field_serializer("starts_at", "expires_at", when_used="json")
    def utc_timestamp(self, value: datetime) -> datetime:
        return value.astimezone(UTC)


class StaffOfferHistory(ApiSchema):
    items: list[StaffHistoricalOffer]
    has_more: bool


class OfferList(ApiSchema):
    items: list[OfferView]


class StaffActiveOffer(OfferView):
    auto_reoffer: bool


class StaffActiveOfferList(ApiSchema):
    items: list[StaffActiveOffer]
    capped: bool


def live_offer_for_slot(now: datetime, *, exclude_offer_id: UUID | None = None) -> Exists:
    """A ScheduleSlot-correlated hold predicate, including expiry on every read."""
    live = select(AppointmentOffer.id).where(
        AppointmentOffer.tenant_id == ScheduleSlot.tenant_id, AppointmentOffer.slot_id == ScheduleSlot.id,
        AppointmentOffer.status == "offered", AppointmentOffer.expires_at > now).correlate(ScheduleSlot)
    if exclude_offer_id is not None:
        live = live.where(AppointmentOffer.id != exclude_offer_id)
    return live.exists()


def offer_booking_snapshot(db: Session, offer_id: UUID, user_id: UUID,
                           *, tenant_id: UUID | None = None) -> AppointmentOffer | None:
    query = select(AppointmentOffer).where(AppointmentOffer.id == offer_id, AppointmentOffer.customer_id == user_id)
    if tenant_id is not None:
        query = query.where(AppointmentOffer.tenant_id == tenant_id)
    return db.scalar(query.execution_options(populate_existing=True))


def lock_offer_customer(db: Session, user_id: UUID) -> None:
    from .main import advisory_lock

    advisory_lock(db, [_user_lock_hash(user_id)])


def revoke_waitlist_offers(db: Session, tenant_id: UUID, waitlist_id: UUID) -> None:
    db.execute(update(AppointmentOffer).where(AppointmentOffer.tenant_id == tenant_id,
        AppointmentOffer.waitlist_id == waitlist_id, AppointmentOffer.status == "offered",
        AppointmentOffer.expires_at > datetime.now(UTC)).values(
            status="revoked", version=AppointmentOffer.version + 1))


def revoke_service_offers(db: Session, tenant_id: UUID, service_id: UUID) -> None:
    db.execute(update(AppointmentOffer).where(AppointmentOffer.tenant_id == tenant_id,
        AppointmentOffer.service_id == service_id, AppointmentOffer.status == "offered",
        AppointmentOffer.expires_at > datetime.now(UTC)).values(
            status="revoked", version=AppointmentOffer.version + 1))


def effective_offer_status(status: str, expires_at: datetime, now: datetime) -> OfferStatus:
    if status == "offered" and expires_at <= now:
        return "expired"
    return cast(OfferStatus, status)


def render_offer(row: AppointmentOffer, slot: ScheduleSlot, tenant: Tenant, service: Service,
                 now: datetime, branch_name: str | None) -> OfferView:
    state = effective_offer_status(row.status, row.expires_at, now)
    return OfferView(id=row.id, slot_id=row.slot_id, service_id=row.service_id, business=tenant.name,
                     branch_name=branch_name,
                     service=service.name, starts_at=slot.starts_at, timezone=tenant.timezone,
                     expires_at=row.expires_at, status=state, version=row.version)


def offer_slot_available(db: Session, tenant_id: UUID, slot: ScheduleSlot,
                         service: Service, now: datetime) -> bool:
    from .schedule_api import RELEASED

    professional = db.scalar(select(Professional.id).where(
        Professional.tenant_id == tenant_id, Professional.id == slot.professional_id, Professional.active))
    if (not service.active or service.mode not in APPOINTMENT_MODES or professional is None
            or not slot.published or slot.allocation != "appointment" or slot.starts_at <= now):
        return False
    if not assignment_active(db, tenant_id, slot.branch_id, slot.resource_id):
        return False
    blocked = db.scalar(select(ScheduleSlot.id).join(Tenant, Tenant.id == ScheduleSlot.tenant_id).where(
        ScheduleSlot.tenant_id == tenant_id, ScheduleSlot.id == slot.id,
        live_offer_for_slot(now) | appointment_block_for_slot(),
    ))
    already_booked = db.scalar(select(exists().where(ScheduleBooking.tenant_id == tenant_id,
        ScheduleBooking.slot_id == slot.id, ScheduleBooking.status.not_in(RELEASED))))
    if blocked is not None or already_booked:
        return False
    return True


def next_eligible_entry(db: Session, tenant_id: UUID, slot: ScheduleSlot, tenant: Tenant,
                        service: Service, now: datetime) -> AppointmentWaitlist | None:
    from .schedule_api import ACTIVE

    day = slot.starts_at.astimezone(ZoneInfo(tenant.timezone)).date()
    offer_for_entry = (AppointmentOffer.tenant_id == tenant_id,
                       AppointmentOffer.waitlist_id == AppointmentWaitlist.id)
    used = exists().where(*offer_for_entry, AppointmentOffer.slot_id == slot.id)
    occupied = exists().where(*offer_for_entry, (AppointmentOffer.status == "accepted") | and_(
        AppointmentOffer.status == "offered", AppointmentOffer.expires_at > now))
    # Booking eligibility is private and this snapshot is advisory only. During acceptance
    # the booking transaction still serializes and rechecks the same customer's live state.
    booked_slot = aliased(ScheduleSlot)
    customer_bookings = select(ScheduleBooking.id).join(booked_slot, and_(
        booked_slot.id == ScheduleBooking.slot_id, booked_slot.tenant_id == ScheduleBooking.tenant_id
    )).where(ScheduleBooking.customer_id == AppointmentWaitlist.customer_id,
             ScheduleBooking.status.in_(ACTIVE)).correlate(AppointmentWaitlist)
    overlaps = customer_bookings.where(booked_slot.starts_at < slot.ends_at,
                                      booked_slot.ends_at > slot.starts_at).exists()
    upcoming_count = customer_bookings.where(booked_slot.ends_at > now).with_only_columns(
        func.count(ScheduleBooking.id)).scalar_subquery()
    # No selected customer or caller-supplied day; stable earliest creation order.
    return db.scalar(select(AppointmentWaitlist).where(
        AppointmentWaitlist.tenant_id == tenant_id, AppointmentWaitlist.service_id == service.id,
        AppointmentWaitlist.day == day, AppointmentWaitlist.status == "waiting",
        ~used, ~occupied, ~overlaps, upcoming_count < 5,
    ).order_by(AppointmentWaitlist.created_at, AppointmentWaitlist.id).limit(1))


def _stage_next_offer(db: Session, tenant: Tenant, slot: ScheduleSlot, service: Service,
                      actor_id: UUID, request_digest: str, *, auto_reoffer: bool = False,
                      reoffer_until: datetime | None = None) -> AppointmentOffer:
    """Stage an offer under the caller's tenant lock; only the caller commits."""
    from .main import ApiError

    def unavailable() -> ApiError:
        return ApiError(409, "SLOT_UNAVAILABLE", "This appointment slot is not available for an offer.")

    now = datetime.now(UTC)
    if ((reoffer_until is not None and now >= reoffer_until)
            or not offer_slot_available(db, tenant.id, slot, service, now)):
        raise unavailable()
    candidate = next_eligible_entry(db, tenant.id, slot, tenant, service, now)
    if candidate is None:
        raise ApiError(409, "WAITLIST_NO_ELIGIBLE_ENTRY", "No eligible waitlist entry remains for this slot.")
    lock_offer_customer(db, candidate.customer_id)
    now = datetime.now(UTC)
    if ((reoffer_until is not None and now >= reoffer_until)
            or not offer_slot_available(db, tenant.id, slot, service, now)):
        raise unavailable()
    current = next_eligible_entry(db, tenant.id, slot, tenant, service, now)
    if current is None or current.id != candidate.id:
        # Do not acquire a second customer lock in this transaction. A retry
        # will select again in FIFO order with a fresh eligibility snapshot.
        raise ApiError(409, "WAITLIST_ELIGIBILITY_CHANGED", "Waitlist eligibility changed. Try again.")
    db.execute(update(AppointmentOffer).where(AppointmentOffer.tenant_id == tenant.id,
        (AppointmentOffer.slot_id == slot.id) | (AppointmentOffer.waitlist_id == candidate.id),
        AppointmentOffer.status == "offered", AppointmentOffer.expires_at <= now
    ).values(status="expired", version=AppointmentOffer.version + 1))
    row = AppointmentOffer(id=uuid4(), tenant_id=tenant.id, slot_id=slot.id, service_id=service.id,
                           waitlist_id=candidate.id, customer_id=candidate.customer_id, created_by=actor_id,
                           request_digest=request_digest, status="offered", version=1, auto_reoffer=auto_reoffer,
                           created_at=now, expires_at=min(slot.starts_at, now + timedelta(minutes=OFFER_MINUTES)))
    db.add(row)
    stage_push(db, "waitlist", row.id, row.customer_id, row.expires_at)
    audit(db, tenant.id, actor_id, "appointment_offer_issued", row.id,
          {"slot_id": str(slot.id), "auto_reoffer": auto_reoffer})
    return row


def reoffer_digest(prior_id: UUID) -> str:
    return hashlib.sha256(b"winterfell:appointment-auto-reoffer:v1:" + prior_id.bytes).hexdigest()


def stage_appointment_reoffer(db: Session, tenant_id: UUID, actor_id: UUID,
                              prior_id: UUID) -> UUID | None:
    """One authorized worker attempt in a fresh transaction; no booking or delivery.

    Only the currently authorized issuer of an opted-in predecessor can run it.
    This does not enqueue jobs and is not exposed through HTTP.
    """
    from .main import ApiError, service_role

    if service_role(db, tenant_id, actor_id, lock=True) not in REOFFER_ROLES:
        raise ApiError(403, "PERMISSION_DENIED", "Only appointment managers may authorize automatic reoffers.")
    prior = db.scalar(select(AppointmentOffer).where(
        AppointmentOffer.tenant_id == tenant_id, AppointmentOffer.id == prior_id))
    if prior is None or not prior.auto_reoffer or prior.created_by != actor_id:
        return None
    digest = reoffer_digest(prior.id)
    existing = db.scalar(select(AppointmentOffer.id).where(
        AppointmentOffer.tenant_id == tenant_id, AppointmentOffer.request_digest == digest))
    if existing is not None:
        return existing
    now = datetime.now(UTC)
    if (prior.expires_at <= now - timedelta(minutes=REOFFER_RETRY_MINUTES)
            or effective_offer_status(prior.status, prior.expires_at, now) not in {"declined", "expired"}):
        return None
    latest = db.scalar(select(AppointmentOffer.id).where(
        AppointmentOffer.tenant_id == tenant_id, AppointmentOffer.slot_id == prior.slot_id
    ).order_by(AppointmentOffer.created_at.desc(), AppointmentOffer.id.desc()).limit(1))
    if latest != prior_id:
        return None
    tenant = db.get(Tenant, tenant_id)
    slot = db.scalar(select(ScheduleSlot).where(
        ScheduleSlot.tenant_id == tenant_id, ScheduleSlot.id == prior.slot_id,
        ScheduleSlot.service_id == prior.service_id))
    service = db.scalar(select(Service).where(
        Service.tenant_id == tenant_id, Service.id == prior.service_id))
    if tenant is None or slot is None or service is None:
        return None
    try:
        return _stage_next_offer(db, tenant, slot, service, actor_id, digest,
                                 reoffer_until=prior.expires_at + timedelta(minutes=REOFFER_RETRY_MINUTES)).id
    except ApiError as error:
        if error.code in {"SLOT_UNAVAILABLE", "WAITLIST_NO_ELIGIBLE_ENTRY"}:
            return None
        raise


def install_appointment_offer_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role
    from .appointment_offer_preview import install_offer_preview_route

    install_offer_preview_route(app)

    def offer_view(db: Session, row: AppointmentOffer, slot: ScheduleSlot, tenant: Tenant,
                   service: Service, now: datetime) -> OfferView:
        branch = db.get(BusinessBranch, slot.branch_id) if slot.branch_id is not None else None
        return render_offer(row, slot, tenant, service, now, branch.name if branch else None)

    def hidden() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    def slot_for(db: Session, tenant_id: UUID, slot_id: UUID) -> ScheduleSlot:
        row = db.scalar(select(ScheduleSlot).where(ScheduleSlot.id == slot_id, ScheduleSlot.tenant_id == tenant_id))
        if row is None:
            raise hidden()
        return row

    @app.get(PATH + "/staff/offers", responses=SERVICE_ERRORS)
    def active_staff_offers(user_id: Principal, db: Database, tenant_id: TenantSelector) -> StaffActiveOfferList:
        if service_role(db, tenant_id, user_id, lock=False) not in ISSUING_ROLES:
            raise ApiError(403, "PERMISSION_DENIED", "Only appointment staff may read active offers.")
        now = datetime.now(UTC)
        # Join through the selected business; return scheduling details, not recipient data.
        query = select(AppointmentOffer, ScheduleSlot, Tenant, Service, BusinessBranch.name).join(
            ScheduleSlot, and_(ScheduleSlot.tenant_id == AppointmentOffer.tenant_id,
                               ScheduleSlot.id == AppointmentOffer.slot_id)
        ).join(Tenant, Tenant.id == AppointmentOffer.tenant_id).join(
            Service, and_(Service.id == AppointmentOffer.service_id, Service.tenant_id == AppointmentOffer.tenant_id)
        ).outerjoin(BusinessBranch, and_(
            BusinessBranch.tenant_id == ScheduleSlot.tenant_id, BusinessBranch.id == ScheduleSlot.branch_id,
        )).where(AppointmentOffer.tenant_id == tenant_id, AppointmentOffer.status == "offered",
                 AppointmentOffer.expires_at > now).order_by(AppointmentOffer.expires_at, AppointmentOffer.id).limit(51)
        rows = db.execute(query).all()
        return StaffActiveOfferList(items=[
            StaffActiveOffer(**render_offer(row, slot, tenant, service, now, branch).model_dump(),
                             auto_reoffer=row.auto_reoffer)
            for row, slot, tenant, service, branch in rows[:50]
        ], capped=len(rows) > 50)

    @app.get(PATH + "/staff/offers/history", responses=SERVICE_ERRORS)
    def staff_offer_history(
        user_id: Principal, db: Database, tenant_id: TenantSelector,
        limit: Annotated[int, Query(ge=1, le=50)] = 20,
        offset: Annotated[int, Query(ge=0, le=1000)] = 0,
    ) -> StaffOfferHistory:
        if service_role(db, tenant_id, user_id, lock=False) not in ISSUING_ROLES:
            raise ApiError(403, "PERMISSION_DENIED", "Only appointment staff may read offer history.")
        now = datetime.now(UTC)
        # Project only history fields and matching keys; never load recipient or booking data.
        rows = db.execute(select(
            AppointmentOffer.id, AppointmentOffer.slot_id, AppointmentOffer.created_by,
            AppointmentOffer.auto_reoffer, AppointmentOffer.status, AppointmentOffer.expires_at,
            ScheduleSlot.starts_at, Service.name.label("service"), BusinessBranch.name.label("branch_name"),
        ).join(ScheduleSlot, and_(
            ScheduleSlot.tenant_id == AppointmentOffer.tenant_id, ScheduleSlot.id == AppointmentOffer.slot_id,
        )).join(Service, and_(
            Service.tenant_id == AppointmentOffer.tenant_id, Service.id == AppointmentOffer.service_id,
        )).outerjoin(BusinessBranch, and_(
            BusinessBranch.tenant_id == ScheduleSlot.tenant_id, BusinessBranch.id == ScheduleSlot.branch_id,
        )).where(
            AppointmentOffer.tenant_id == tenant_id,
            (AppointmentOffer.status != "offered") | (AppointmentOffer.expires_at <= now),
        ).order_by(AppointmentOffer.created_at.desc(), AppointmentOffer.id.desc())
            .offset(offset).limit(limit + 1)).all()
        items = []
        requested = {}
        for row in rows[:limit]:
            status = effective_offer_status(row.status, row.expires_at, now)
            item = StaffHistoricalOffer(
                offer_id=row.id, service=row.service, branch_name=row.branch_name, starts_at=row.starts_at,
                expires_at=row.expires_at, status=cast(TerminalOfferStatus, status),
            )
            items.append(item)
            if row.auto_reoffer and status in {"declined", "expired"}:
                requested[row.created_by, reoffer_digest(row.id), row.slot_id] = item
        if requested:
            # One batch for the page. The unique issuer/digest key identifies at most one direct successor.
            for successor in db.execute(select(
                AppointmentOffer.created_by, AppointmentOffer.request_digest, AppointmentOffer.slot_id,
                AppointmentOffer.status, AppointmentOffer.expires_at,
            ).where(
                AppointmentOffer.tenant_id == tenant_id,
                tuple_(AppointmentOffer.created_by, AppointmentOffer.request_digest, AppointmentOffer.slot_id)
                .in_(list(requested)),
            )):
                item = requested[successor.created_by, successor.request_digest, successor.slot_id]
                item.replacement_status = effective_offer_status(successor.status, successor.expires_at, now)
        return StaffOfferHistory(items=items, has_more=len(rows) > limit)

    @app.get(PATH + "/staff/offers/{offer_id}/status", responses=SERVICE_ERRORS, response_model_exclude_unset=True)
    def staff_appointment_offer_status(offer_id: UUID, user_id: Principal,
                                       db: Database, tenant_id: TenantSelector) -> StaffOfferStatus:
        if service_role(db, tenant_id, user_id, lock=False) not in ISSUING_ROLES:
            raise ApiError(403, "PERMISSION_DENIED", "Only appointment staff may read offer status.")
        row = db.execute(select(
            AppointmentOffer.status, AppointmentOffer.expires_at, AppointmentOffer.slot_id, AppointmentOffer.auto_reoffer,
        ).where(AppointmentOffer.tenant_id == tenant_id, AppointmentOffer.id == offer_id)).one_or_none()
        if row is None:
            raise hidden()
        now = datetime.now(UTC)
        status = effective_offer_status(row.status, row.expires_at, now)
        if not row.auto_reoffer or status not in {"declined", "expired"}:
            return StaffOfferStatus(status=status)
        replacement = db.execute(select(AppointmentOffer.status, AppointmentOffer.expires_at).where(
            AppointmentOffer.tenant_id == tenant_id, AppointmentOffer.slot_id == row.slot_id,
            AppointmentOffer.request_digest == reoffer_digest(offer_id),
        )).one_or_none()
        return StaffOfferStatus(status=status, replacement_status=(
            effective_offer_status(replacement.status, replacement.expires_at, now) if replacement else None
        ))

    @app.patch(PATH + "/staff/offers/{offer_id}/withdraw", responses=SERVICE_ERRORS,
               response_model_exclude_unset=True)
    def withdraw_appointment_offer(offer_id: UUID, payload: OfferVersion, user_id: Principal,
                                   db: Database, tenant_id: TenantSelector) -> StaffOfferStatus:
        if service_role(db, tenant_id, user_id, lock=True) not in REOFFER_ROLES:
            raise ApiError(403, "PERMISSION_DENIED", "Only appointment managers may withdraw an offer.")
        lookup = db.scalar(select(AppointmentOffer).where(
            AppointmentOffer.tenant_id == tenant_id, AppointmentOffer.id == offer_id))
        if lookup is None:
            raise hidden()
        # Match acceptance and expiry/decline transactions: tenant before customer.
        lock_offer_customer(db, lookup.customer_id)
        row = offer_booking_snapshot(db, offer_id, lookup.customer_id, tenant_id=tenant_id)
        if row is None:
            raise hidden()
        if row.version != payload.expected_version:
            raise ApiError(409, "STALE_VERSION", "Refresh the offer before retrying.")
        if effective_offer_status(row.status, row.expires_at, datetime.now(UTC)) != "offered":
            raise ApiError(409, "OFFER_NOT_ACTIVE", "This appointment offer is no longer active.")
        row.status = "revoked"
        row.version += 1
        audit(db, tenant_id, user_id, "appointment_offer_withdrawn", row.id, {"slot_id": str(row.slot_id)})
        db.commit()
        return StaffOfferStatus(status="revoked")

    @app.post(PATH + "/staff/offers", status_code=201, responses=SERVICE_ERRORS)
    def issue_appointment_offer(payload: IssueOffer, key: IssueKey, user_id: Principal,
                                db: Database, tenant_id: TenantSelector) -> OfferView:
        role = service_role(db, tenant_id, user_id, lock=True)
        if role not in ISSUING_ROLES:
            raise ApiError(403, "PERMISSION_DENIED", "Only appointment staff may issue an offer.")
        if payload.auto_reoffer and role not in REOFFER_ROLES:
            raise ApiError(403, "PERMISSION_DENIED", "Only appointment managers may authorize automatic reoffers.")
        # Bound to the issuing actor and tenant, without storing the raw header.
        request_digest = hashlib.sha256(b"winterfell:appointment-offer:v1:" + key.encode()).hexdigest()
        previous = db.scalar(select(AppointmentOffer).where(AppointmentOffer.tenant_id == tenant_id,
            AppointmentOffer.created_by == user_id, AppointmentOffer.request_digest == request_digest))
        if previous is not None and (previous.slot_id != payload.slot_id
                                     or previous.auto_reoffer != payload.auto_reoffer):
            raise ApiError(409, "IDEMPOTENCY_CONFLICT", "This request key was already used for a different offer.")
        slot = slot_for(db, tenant_id, payload.slot_id)
        tenant = db.get(Tenant, tenant_id)
        service = db.scalar(select(Service).where(Service.tenant_id == tenant_id, Service.id == slot.service_id))
        if tenant is None or service is None:
            raise hidden()
        now = datetime.now(UTC)
        if previous is not None:
            return offer_view(db, previous, slot, tenant, service, now)
        row = _stage_next_offer(db, tenant, slot, service, user_id, request_digest,
                                auto_reoffer=payload.auto_reoffer)
        result = offer_view(db, row, slot, tenant, service, now)
        db.commit()
        return result

    @app.get(PATH + "/offers", responses=SERVICE_ERRORS)
    def my_appointment_offers(user_id: Principal, db: Database) -> OfferList:
        now = datetime.now(UTC)
        priority = case((and_(AppointmentOffer.status == "offered", AppointmentOffer.expires_at > now), 0), else_=1)
        query = select(AppointmentOffer, ScheduleSlot, Tenant, Service, BusinessBranch.name).join(
            ScheduleSlot, and_(ScheduleSlot.tenant_id == AppointmentOffer.tenant_id,
                               ScheduleSlot.id == AppointmentOffer.slot_id)
        ).join(Tenant, Tenant.id == AppointmentOffer.tenant_id).join(
            Service, and_(Service.id == AppointmentOffer.service_id, Service.tenant_id == AppointmentOffer.tenant_id)
        ).outerjoin(BusinessBranch, and_(
            BusinessBranch.tenant_id == ScheduleSlot.tenant_id, BusinessBranch.id == ScheduleSlot.branch_id,
        )).where(AppointmentOffer.customer_id == user_id).order_by(
            priority, AppointmentOffer.created_at.desc(), AppointmentOffer.id.desc()).limit(100)
        return OfferList(items=[render_offer(row, slot, tenant, service, now, branch_name)
                                for row, slot, tenant, service, branch_name in db.execute(query)])

    @app.patch(PATH + "/offers/{offer_id}/decline", responses=SERVICE_ERRORS)
    def decline_appointment_offer(offer_id: UUID, payload: OfferVersion, user_id: Principal,
                                  db: Database) -> OfferView:
        lookup = offer_booking_snapshot(db, offer_id, user_id)
        if lookup is None:
            raise hidden()
        tenant = db.scalar(select(Tenant).where(Tenant.id == lookup.tenant_id).with_for_update(of=Tenant))
        if tenant is None:
            raise hidden()
        lock_offer_customer(db, user_id)
        row = offer_booking_snapshot(db, offer_id, user_id, tenant_id=tenant.id)
        if row is None:
            raise hidden()
        if row.version != payload.expected_version:
            raise ApiError(409, "STALE_VERSION", "Refresh the offer before retrying.")
        now = datetime.now(UTC)
        if row.expires_at <= now and row.status in ("offered", "expired"):
            raise ApiError(409, "OFFER_EXPIRED", "This appointment offer has expired.")
        if row.status != "offered":
            raise ApiError(409, "OFFER_NOT_ACTIVE", "This appointment offer is no longer active.")
        slot = slot_for(db, tenant.id, row.slot_id)
        service = db.scalar(select(Service).where(Service.tenant_id == tenant.id, Service.id == row.service_id))
        if service is None:
            raise hidden()
        row.status = "declined"
        row.version += 1
        result = offer_view(db, row, slot, tenant, service, now)
        db.commit()
        return result
