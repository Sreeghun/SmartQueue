"""Draft scheduling API. All scheduling mutations serialize on the tenant row."""
import hashlib
from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta
from secrets import token_urlsafe
from typing import Annotated, Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import FastAPI, Header, Query, Request, Response
from pydantic import AwareDatetime, Field, StringConstraints
from sqlalchemy import Date, cast, exists, func, select, tuple_, update
from sqlalchemy.orm import Session

from .appointment_closures import appointment_block_for_slot, appointment_closed, closure_days, hits_closure, window_days
from .appointment_recovery import find_recovery_options
from .appointment_queue_policy import QueuePolicyView, appointment_queue_policy
from .appointment_offers import live_offer_for_slot, lock_offer_customer, offer_booking_snapshot
from .branch_travel_policy import active_travel_routes
from .dependent_profiles import DependentView, customer_booking_lock
from .group_booking_policy import (
    MAX_ACTIVE_CUSTOMER_APPOINTMENTS, AttendeeInterval, AttendeeVisit, GroupBookingRequest, GroupItem,
    first_itinerary_conflict, has_attendee_overlap,
)
from .incident_proposal_status import effective_proposal_status
from .live_queue_api import require_queue_service
from .service_capacity import allocation_allowed, effective_walk_in_frequency
from .mobile_push import stage_push
from .models import (
    AppointmentWaitlist, BusinessBranch, BusinessProfile, CounterAssignment, DependentProfile, LiveQueueSession, LiveQueueToken,
    Professional, RecurringSchedule, RescheduleProposal, ScheduleBooking, ScheduleBookingGroup,
    ScheduleCallReceipt, ScheduleEvent, ScheduleSlot, Service, ServiceCounter, Tenant, VerifiedRating,
)
from .phase1_db_timing import booking_timing_checkpoint, record_committed_booking_timing
from .recurring import NewRecurring, RecurringPolicy, RecurringView, ReviseRecurring, materialize
from .schemas import MAX_SERVICE_PRICE_MINOR, ApiSchema, UtcTimestamp
from .scheduling import Forecast, ForecastItem, deadline_risk, forecast, generate_intervals, overlaps
from .slot_assignment import SlotAssignment, active_catalog_assignment, assignment_active, occupied_slots, same_slot
from .staff_api import audit
from .walk_in_dispatch_policy import ACTIVE, RELEASED, available_walk_in_reserves, dispatch_guidance
from .walk_in_gaps import ReserveWalkInGap, WalkInGapRequest, WalkInGapView, first_walk_in_gap
from .auto_walk_in import (ApproveAutoWalkIn, AutoWalkInPolicy, AutoWalkInView, StopAutoWalkIn,
                           auto_policy_active, auto_policy_view)
from .schedule_disruptions import ScheduleDisruption

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Key = Annotated[str, Header(alias="Idempotency-Key", min_length=1, max_length=128)]


class NewProfessional(ApiSchema):
    name: Name
    specialty: Name


class NewSlot(SlotAssignment):
    professional_id: UUID
    service_id: UUID
    starts_at: AwareDatetime
    buffer_min: int = Field(default=10, ge=0, le=120, strict=True)
    allocation: Literal["appointment", "walk_in", "recovery"] = "appointment"
    published: bool = False


class GenerateSlots(SlotAssignment):
    professional_id: UUID
    service_id: UUID
    first_date: date
    last_date: date
    opens: time
    closes: time
    weekdays: list[int] = Field(min_length=1, max_length=7)
    break_start: time | None = None
    break_end: time | None = None
    buffer_min: int = Field(default=10, ge=0, le=120, strict=True)
    walk_in_every: int = Field(default=0, ge=0, le=30, strict=True)


class GeneratedSlots(ApiSchema):
    created: int
    existing: int
    skipped_past: int


class NewBooking(ApiSchema):
    slot_id: UUID
    deadline: AwareDatetime | None = None
    accept_risk: bool = Field(default=False, strict=True)


class CustomerBooking(NewBooking):
    dependent_id: UUID | None = None


class RescheduleBooking(NewBooking):
    expected_version: int = Field(ge=1, strict=True)


class AcceptAppointmentOffer(ApiSchema):
    expected_version: int = Field(ge=1, le=2147483647, strict=True)


class NewWalkIn(ApiSchema):
    slot_id: UUID


class BookingAction(ApiSchema):
    action: Literal["check_in", "start", "complete", "cancel", "no_show", "extend", "skip", "recall",
                    "hold_call", "resume_call", "transfer_call"]
    expected_version: int = Field(ge=1, strict=True)
    remaining_min: int | None = Field(default=None, ge=1, le=1440, strict=True)
    skip_reason: Literal["not_present", "not_ready"] | None = None
    target_counter_id: UUID | None = None


class ProfessionalView(NewProfessional):
    id: UUID


class SlotView(ApiSchema):
    id: UUID
    tenant_id: UUID
    professional_id: UUID
    service_id: UUID
    business: str
    branch_name: str | None = None
    category: str
    timezone: str
    professional: str
    specialty: str
    service: str
    starts_at: UtcTimestamp
    ends_at: UtcTimestamp
    duration_min: int
    buffer_min: int
    allocation: str
    available: bool
    published: bool
    estimated_start: UtcTimestamp
    estimated_finish: UtcTimestamp
    upper_finish: UtcTimestamp


class CatalogSlotView(SlotView):
    price_minor: int | None
    price_currency: Literal["INR"] | None


class IssueRescheduleProposal(ApiSchema):
    slot_id: UUID
    incident_id: UUID | None = None
    expected_version: int = Field(ge=1, le=2147483647, strict=True)


class AcceptRescheduleProposal(ApiSchema):
    accept_risk: bool = Field(default=False, strict=True)


class DeclineRescheduleProposal(ApiSchema):
    pass


class RescheduleProposalView(ApiSchema):
    id: UUID
    booking_id: UUID
    current: SlotView
    replacement: SlotView
    expires_at: UtcTimestamp
    deadline: UtcTimestamp | None
    status: str


class CallNext(ApiSchema):
    professional_id: UUID
    expected_booking_id: UUID
    expected_version: int = Field(ge=1, strict=True)


class DispatchWalkIn(ApiSchema):
    counter_id: UUID
    slot_id: UUID | None = None
    expected_token_id: UUID
    expected_version: int = Field(ge=1, strict=True)
    auto_reserve_version: int | None = Field(default=None, ge=1, strict=True)


class DispatchCounterView(ApiSchema):
    id: UUID
    name: str


class DispatchSlotView(ApiSchema):
    id: UUID
    professional: str
    starts_at: UtcTimestamp


class DispatchOptions(ApiSchema):
    counters: list[DispatchCounterView]
    slots: list[DispatchSlotView]
    timezone: str
    auto_reserve_version: int | None = None


class BookingView(ApiSchema):
    id: UUID
    token_number: int
    ahead: int | None
    slot: SlotView
    source: str
    status: str
    deadline: UtcTimestamp | None
    risk: str
    actual_start: UtcTimestamp | None
    actual_finish: UtcTimestamp | None
    version: int
    counter_id: UUID | None = None
    call_held: bool = Field(default=False, exclude_if=lambda value: not value)
    dependent: DependentView | None = Field(default=None, exclude_if=lambda value: value is None)


class GroupFinish(ApiSchema):
    estimated_finish: UtcTimestamp
    upper_finish: UtcTimestamp
    deadline: UtcTimestamp | None
    risk: str


class GroupBookingPreview(GroupFinish):
    slots: list[SlotView]


class GroupBookingReceipt(GroupFinish):
    id: UUID
    items: list[BookingView]


class MoveGroupMember(ApiSchema):
    booking_id: UUID
    expected_version: int = Field(ge=1, le=2147483647, strict=True)
    slot_id: UUID


class RescheduleGroup(ApiSchema):
    deadline: AwareDatetime | None = None
    items: list[MoveGroupMember] = Field(min_length=2, max_length=MAX_ACTIVE_CUSTOMER_APPOINTMENTS)
    accept_risk: bool = Field(default=False, strict=True)


class GroupRescheduleMemberPreview(ApiSchema):
    booking_id: UUID
    slot_id: UUID
    deadline: UtcTimestamp | None
    risk: str


class GroupReschedulePreview(GroupBookingPreview):
    requires_risk_acceptance: bool
    members: list[GroupRescheduleMemberPreview]


class AppointmentCheckInCode(ApiSchema):
    code: Annotated[str, StringConstraints(strip_whitespace=True, min_length=55, max_length=55,
                                           pattern=r"^Appointment [A-Za-z0-9_-]{43}$")]


class AppointmentCheckInRedemption(AppointmentCheckInCode):
    start_service: bool = Field(default=False, strict=True)


class AppointmentCheckInCredential(AppointmentCheckInCode):
    expires_at: UtcTimestamp
    valid_from: UtcTimestamp | None = None


class AppointmentCheckInPreview(ApiSchema):
    token_number: int
    service: str
    starts_at: UtcTimestamp
    timezone: str



def install_schedule_routes(app: FastAPI) -> None:
    # Import existing app dependencies only after they have been defined.
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, advisory_lock, digest, service_role

    def error(status: int, code: str, message: str) -> ApiError:
        return ApiError(status, code, message)

    def tenant_lock(db: Session, tenant_id: UUID) -> Tenant:
        tenant = db.scalar(select(Tenant).where(Tenant.id == tenant_id, Tenant.status == "active").with_for_update())
        if tenant is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        return tenant

    def staff(db: Session, tenant_id: UUID, user_id: UUID, roles: set[str]) -> None:
        # service_role acquires tenant then membership in a fixed order.
        if service_role(db, tenant_id, user_id) not in roles:
            raise error(403, "PERMISSION_DENIED", "Permission denied.")

    operators = {"owner", "manager", "receptionist"}

    def validate_assignment(db: Session, tenant_id: UUID, branch_id: UUID | None,
                            resource_id: UUID | None) -> None:
        if branch_id is None and resource_id is not None:
            raise error(422, "INVALID_ASSIGNMENT", "Select a branch before assigning a resource.")
        if not assignment_active(db, tenant_id, branch_id, resource_id):
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    def get_slot(db: Session, slot_id: UUID, tenant_id: UUID | None = None) -> ScheduleSlot:
        q = select(ScheduleSlot).where(ScheduleSlot.id == slot_id)
        if tenant_id is not None:
            q = q.where(ScheduleSlot.tenant_id == tenant_id)
        slot = db.scalar(q)
        if slot is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        return slot

    def provider_items(db: Session, slot: ScheduleSlot) -> list[ForecastItem]:
        rows = db.execute(select(ScheduleBooking, ScheduleSlot).join(
            ScheduleSlot, ScheduleSlot.id == ScheduleBooking.slot_id,
        ).where(ScheduleSlot.tenant_id == slot.tenant_id,
                ScheduleSlot.professional_id == slot.professional_id,
                ScheduleBooking.status.in_(ACTIVE))).all()
        return [ForecastItem(str(b.id), s.starts_at, s.duration_min, s.buffer_min,
                             b.actual_start, b.expected_end) for b, s in rows]

    def estimate(db: Session, slot: ScheduleSlot, booking: ScheduleBooking | None = None) -> Forecast:
        now = datetime.now(UTC)
        if booking is not None and booking.actual_finish is not None and booking.actual_start is not None:
            return Forecast(booking.actual_start, booking.actual_finish, booking.actual_finish)
        items = provider_items(db, slot)
        key = str(booking.id) if booking is not None else "candidate"
        if not any(item.id == key for item in items):
            items.append(ForecastItem(key, slot.starts_at, slot.duration_min, slot.buffer_min))
        return forecast(items, now)[key]

    def make_slot_view(slot: ScheduleSlot, tenant: Tenant, professional: Professional,
                       service: Service, taken: bool, projected: Forecast, now: datetime,
                       branch_name: str | None) -> SlotView:
        return SlotView(id=slot.id, tenant_id=tenant.id, professional_id=professional.id, service_id=service.id,
                        business=tenant.name, branch_name=branch_name, category=tenant.category, timezone=tenant.timezone,
                        professional=professional.name, specialty=professional.specialty,
                        service=service.name, starts_at=slot.starts_at, ends_at=slot.ends_at,
                        duration_min=slot.duration_min, buffer_min=slot.buffer_min, allocation=slot.allocation,
                        available=not taken and slot.starts_at > now and service.active and professional.active
                        and allocation_allowed(service.mode, slot.allocation),
                        published=slot.published, estimated_start=projected.start, estimated_finish=projected.finish,
                        upper_finish=projected.upper_finish)

    def slot_view(db: Session, slot: ScheduleSlot, projection: Forecast | None = None, *,
                  exclude_offer_id: UUID | None = None, now: datetime | None = None) -> SlotView:
        tenant = db.get(Tenant, slot.tenant_id)
        professional = db.get(Professional, slot.professional_id)
        service = db.get(Service, slot.service_id)
        assert tenant is not None and professional is not None and service is not None
        taken = db.scalar(select(exists().where(ScheduleBooking.slot_id == slot.id,
                                                ScheduleBooking.status.not_in(RELEASED))))
        now = now or datetime.now(UTC)
        unavailable = not taken and slot.allocation == "appointment" and db.scalar(
            select(ScheduleSlot.id).join(Tenant, Tenant.id == ScheduleSlot.tenant_id).where(
                ScheduleSlot.id == slot.id,
                live_offer_for_slot(now, exclude_offer_id=exclude_offer_id) | appointment_block_for_slot(),
            )) is not None
        branch = db.get(BusinessBranch, slot.branch_id) if slot.branch_id is not None else None
        return make_slot_view(slot, tenant, professional, service, bool(taken or unavailable),
                              projection or estimate(db, slot), now, branch.name if branch else None)

    def slot_views(db: Session, rows: list[ScheduleSlot], *,
                   bookings: list[ScheduleBooking] | None = None,
                   ahead: dict[UUID, int] | None = None,
                   max_provider_rows: int | None = None) -> list[SlotView]:
        # A bounded page uses batched lookups rather than per-slot database queries.
        # The authoritative booking mutation still revalidates availability under lock.
        if not rows:
            return []
        tenants = {t.id: t for t in db.scalars(select(Tenant).where(Tenant.id.in_({s.tenant_id for s in rows})))}
        professionals = {p.id: p for p in db.scalars(select(Professional).where(
            Professional.id.in_({s.professional_id for s in rows})))}
        services = {s.id: s for s in db.scalars(select(Service).where(Service.id.in_({r.service_id for r in rows})))}
        branch_ids = {slot.branch_id for slot in rows if slot.branch_id is not None}
        branches = {branch.id: branch.name for branch in db.scalars(
            select(BusinessBranch).where(BusinessBranch.id.in_(branch_ids))
        )} if branch_ids else {}
        taken = set(db.scalars(select(ScheduleBooking.slot_id).where(
            ScheduleBooking.slot_id.in_({s.id for s in rows}), ScheduleBooking.status.not_in(RELEASED))))
        provider_query = select(ScheduleBooking, ScheduleSlot).join(
            ScheduleSlot, ScheduleSlot.id == ScheduleBooking.slot_id).where(
            tuple_(ScheduleSlot.tenant_id, ScheduleSlot.professional_id).in_(
                {(s.tenant_id, s.professional_id) for s in rows}), ScheduleBooking.status.in_(ACTIVE))
        if max_provider_rows is not None:
            provider_query = provider_query.limit(max_provider_rows + 1)
        provider_rows = db.execute(provider_query).all()
        if max_provider_rows is not None and len(provider_rows) > max_provider_rows:
            raise error(503, "CATALOG_FINISH_LIMIT", "Too many appointments to estimate safely. Narrow your search.")
        active: dict[tuple[UUID, UUID], list[ForecastItem]] = {}
        serving: set[str] = set()
        for b, s in provider_rows:
            if ahead is not None and b.status == "serving":
                serving.add(str(b.id))
            active.setdefault((s.tenant_id, s.professional_id), []).append(ForecastItem(
                str(b.id), s.starts_at, s.duration_min, s.buffer_min, b.actual_start, b.expected_end))
        now = datetime.now(UTC)
        taken.update(db.scalars(select(ScheduleSlot.id).join(Tenant, Tenant.id == ScheduleSlot.tenant_id).where(
            ScheduleSlot.id.in_({s.id for s in rows if s.allocation == "appointment"}),
            live_offer_for_slot(now) | appointment_block_for_slot())))
        result = []
        for index, slot in enumerate(rows):
            provider = (slot.tenant_id, slot.professional_id)
            items = active.get(provider, [])
            booking = bookings[index] if bookings is not None else None
            if booking is not None and ahead is not None and booking.status == "checked_in":
                ahead[booking.id] = sum(
                    item.id != str(booking.id) and (item.id in serving or item.start < slot.starts_at)
                    for item in items
                )
            if booking is not None and booking.actual_start is not None and booking.actual_finish is not None:
                projected = Forecast(booking.actual_start, booking.actual_finish, booking.actual_finish)
            else:
                key = str(booking.id) if booking is not None else "candidate"
                candidate = ForecastItem(key, slot.starts_at, slot.duration_min, slot.buffer_min)
                projected = forecast(items if any(item.id == key for item in items) else [*items, candidate], now)[key]
            result.append(make_slot_view(slot, tenants[slot.tenant_id], professionals[slot.professional_id],
                services[slot.service_id], slot.id in taken, projected, now,
                branches.get(slot.branch_id) if slot.branch_id is not None else None))
        return result

    def attendee_view(db: Session, customer_id: UUID, dependent_id: UUID | None) -> DependentView | None:
        if dependent_id is None:
            return None
        profile = db.get(DependentProfile, dependent_id)
        if profile is not None and profile.owner_id == customer_id:
            return DependentView(id=profile.id, name=profile.name)
        return None

    def booking_view(db: Session, b: ScheduleBooking, *, customer_id: UUID | None = None,
                     projection: Forecast | None = None) -> BookingView:
        slot = get_slot(db, b.slot_id, b.tenant_id)
        projected = projection or estimate(db, slot, b)
        ahead = None
        if b.status == "checked_in":
            ahead = db.scalar(select(func.count()).select_from(ScheduleBooking).join(
                ScheduleSlot, ScheduleSlot.id == ScheduleBooking.slot_id).where(
                ScheduleBooking.tenant_id == b.tenant_id,
                ScheduleSlot.professional_id == slot.professional_id, ScheduleBooking.id != b.id,
                ScheduleBooking.status.in_(ACTIVE),
                (ScheduleBooking.status == "serving") | (ScheduleSlot.starts_at < slot.starts_at))) or 0
        dependent = (attendee_view(db, customer_id, b.dependent_id)
                     if customer_id is not None and b.customer_id == customer_id else None)
        return make_booking_view(b, slot_view(db, slot, projected), projected, ahead, dependent)

    def make_booking_view(b: ScheduleBooking, slot: SlotView, projected: Forecast,
                          ahead: int | None, dependent: DependentView | None) -> BookingView:
        return BookingView(id=b.id, token_number=b.token_number, ahead=ahead,
                           slot=slot, source=b.source, status=b.status,
                           deadline=b.deadline, risk=deadline_risk(projected, b.deadline),
                           actual_start=b.actual_start, actual_finish=b.actual_finish, version=b.version,
                           counter_id=b.counter_id, call_held=b.call_held, dependent=dependent)

    @app.get("/api/v1/schedule/catalog", responses=SERVICE_ERRORS)
    def catalog(db: Database, limit: Annotated[int, Query(ge=1, le=100)] = 40,
                tenant_id: UUID | None = None, from_time: AwareDatetime | None = None,
                until_time: AwareDatetime | None = None, day: date | None = None,
                one_per_business: bool = False,
                service: Annotated[str | None, Query(max_length=80, pattern=r"^[^\x00]*$")] = None,
                locality: Annotated[str | None, Query(max_length=200, pattern=r"^[^\x00]*$")] = None,
                max_price_minor: Annotated[int | None, Query(ge=0, le=MAX_SERVICE_PRICE_MINOR)] = None,
                min_rating: Annotated[int | None, Query(ge=1, le=5)] = None,
                visit_day: date | None = None,
                finish_by: Annotated[str | None, Query(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")] = None,
                ) -> list[CatalogSlotView]:
        if finish_by is not None and visit_day is None:
            raise error(422, "FINISH_DATE_REQUIRED", "Choose a visit date before filtering by finish time.")
        now = datetime.now(UTC)
        query = (select(ScheduleSlot).join(Tenant, Tenant.id == ScheduleSlot.tenant_id)
                           .join(Service, Service.id == ScheduleSlot.service_id)
                           .join(Professional, Professional.id == ScheduleSlot.professional_id)
                           .where(ScheduleSlot.published, ScheduleSlot.allocation == "appointment",
                                  ScheduleSlot.starts_at > now, Tenant.status == "active",
                                  Service.active, Service.mode != "queue_only", Professional.active,
                                  active_catalog_assignment(), ~live_offer_for_slot(now), ~appointment_block_for_slot(),
                                  ~exists().where(ScheduleBooking.slot_id == ScheduleSlot.id,
                                                  ScheduleBooking.status.not_in(RELEASED))))
        if tenant_id is not None:
            query = query.where(ScheduleSlot.tenant_id == tenant_id)
        if day is not None:
            if tenant_id is None or from_time is not None or until_time is not None:
                raise error(422, "INVALID_DATE", "A business-local date requires a business and no timestamp filters.")
            tenant = db.scalar(select(Tenant).where(Tenant.id == tenant_id, Tenant.status == "active"))
            if tenant is None:
                return []
            zone = ZoneInfo(tenant.timezone)
            today = datetime.now(UTC).astimezone(zone).date()
            if not today <= day <= today + timedelta(days=366):
                return []
            begin = datetime.combine(day, time.min, zone).astimezone(UTC)
            end = datetime.combine(day + timedelta(days=1), time.min, zone).astimezone(UTC)
            query = query.where(ScheduleSlot.starts_at >= begin, ScheduleSlot.starts_at < end)
        if visit_day is not None:
            if day is not None or from_time is not None or until_time is not None:
                raise error(422, "INVALID_DATE", "A discovery visit date cannot be combined with other date filters.")
            if not now.date() - timedelta(days=1) <= visit_day <= now.date() + timedelta(days=367):
                return []
            midnight = datetime.combine(visit_day, time.min, UTC)
            # Bound the slot scan first; the exact date is then evaluated in each business timezone.
            local_start_day = cast(func.timezone(Tenant.timezone, ScheduleSlot.starts_at), Date)
            local_today = cast(func.timezone(Tenant.timezone, now), Date)
            query = query.where(
                ScheduleSlot.starts_at >= midnight - timedelta(days=1),
                ScheduleSlot.starts_at < midnight + timedelta(days=2),
                local_start_day == visit_day, local_today >= visit_day - timedelta(days=366),
            )
        if from_time is not None:
            query = query.where(ScheduleSlot.starts_at >= from_time)
        if until_time is not None:
            query = query.where(ScheduleSlot.starts_at < until_time)
        service_name = service.strip() if service is not None else ""
        if service_name:
            query = query.where(Service.name.icontains(service_name, autoescape=True))
        locality_name = locality.strip() if locality is not None else ""
        if locality_name:
            query = query.where(exists().where(
                BusinessProfile.tenant_id == ScheduleSlot.tenant_id,
                BusinessProfile.locality.icontains(locality_name, autoescape=True),
            ))
        if max_price_minor is not None:
            query = query.where(Service.price_minor <= max_price_minor)
        if min_rating is not None:
            meets_rating = (select(VerifiedRating.tenant_id)
                            .where(VerifiedRating.tenant_id == ScheduleSlot.tenant_id, ~VerifiedRating.hidden)
                            .group_by(VerifiedRating.tenant_id).having(func.avg(VerifiedRating.stars) >= min_rating)
                            .correlate(ScheduleSlot).exists())
            query = query.where(meets_rating)
        if finish_by is not None:
            from .catalog_finish import MAX_FINISH_CANDIDATES, MAX_FINISH_PROVIDER_ROWS, finish_cutoffs

            assert visit_day is not None
            # Forecast before grouping or applying the result limit. A wider result
            # cannot be silently truncated without hiding otherwise eligible businesses.
            rows = db.execute(query.add_columns(Service.price_minor)
                              .order_by(ScheduleSlot.starts_at, ScheduleSlot.id).limit(MAX_FINISH_CANDIDATES + 1)).all()
            if len(rows) > MAX_FINISH_CANDIDATES:
                raise error(503, "CATALOG_FINISH_LIMIT", "Too many appointments to estimate safely. Narrow your search.")
            prices = {row[0].id: row[1] for row in rows}
            views = slot_views(db, [row[0] for row in rows], max_provider_rows=MAX_FINISH_PROVIDER_ROWS)
            cutoffs = finish_cutoffs(visit_day, finish_by, {view.timezone for view in views})
            matches: list[CatalogSlotView] = []
            seen: set[UUID] = set()
            for view in views:
                cutoff = cutoffs.get(view.timezone)
                if (not view.available or cutoff is None
                        or not view.starts_at < view.estimated_finish <= view.upper_finish <= cutoff):
                    continue
                if one_per_business and view.tenant_id in seen:
                    continue
                seen.add(view.tenant_id)
                price = prices[view.id]
                matches.append(CatalogSlotView(**view.model_dump(), price_minor=price,
                                               price_currency="INR" if price is not None else None))
                if len(matches) == limit:
                    break
            return matches
        if one_per_business:
            # PostgreSQL DISTINCT ON: earliest matching available interval for each business.
            ids = query.with_only_columns(ScheduleSlot.id, ScheduleSlot.tenant_id).distinct(
                ScheduleSlot.tenant_id).order_by(ScheduleSlot.tenant_id, ScheduleSlot.starts_at, ScheduleSlot.id).subquery()
            query = (select(ScheduleSlot).join(ids, ScheduleSlot.id == ids.c.id)
                     .join(Service, Service.id == ScheduleSlot.service_id))
        rows = db.execute(query.add_columns(Service.price_minor)
                          .order_by(ScheduleSlot.starts_at, ScheduleSlot.id).limit(limit)).all()
        prices = {row[0].id: row[1] for row in rows}
        return [CatalogSlotView(**view.model_dump(), price_minor=prices[view.id],
                                price_currency="INR" if prices[view.id] is not None else None)
                for view in slot_views(db, [row[0] for row in rows])]

    def recurring_view(rule: RecurringSchedule) -> RecurringView:
        return RecurringView.model_validate({**rule.policy, "id": rule.id,
            "professional_id": rule.professional_id, "service_id": rule.service_id,
            "branch_id": rule.branch_id, "resource_id": rule.resource_id,
            "active": rule.active, "next_refresh_at": rule.next_refresh_at,
            "created": rule.created, "existing": rule.existing, "conflicts": rule.conflicts,
            "skipped_days": rule.skipped_days})

    @app.get("/api/v1/schedule/recurring", responses=SERVICE_ERRORS)
    def recurring_rules(user_id: Principal, db: Database, tenant_id: TenantSelector) -> list[RecurringView]:
        staff(db, tenant_id, user_id, {"owner", "manager"})
        return [recurring_view(row) for row in db.scalars(select(RecurringSchedule).where(
            RecurringSchedule.tenant_id == tenant_id).order_by(RecurringSchedule.id).limit(100))]

    @app.post("/api/v1/schedule/recurring", status_code=201, responses=SERVICE_ERRORS)
    def create_recurring(payload: NewRecurring, user_id: Principal, db: Database,
                         tenant_id: TenantSelector) -> RecurringView:
        staff(db, tenant_id, user_id, {"owner", "manager"})
        tenant = tenant_lock(db, tenant_id)
        validate_assignment(db, tenant_id, payload.branch_id, payload.resource_id)
        professional = db.scalar(select(Professional).where(Professional.id == payload.professional_id,
            Professional.tenant_id == tenant_id, Professional.active))
        service = db.scalar(select(Service).where(Service.id == payload.service_id,
            Service.tenant_id == tenant_id, Service.active))
        if professional is None or service is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        now = datetime.now(UTC)
        today = now.astimezone(ZoneInfo(tenant.timezone)).date()
        if not today <= payload.first_date <= today + timedelta(days=payload.horizon_days - 1):
            raise error(422, "INVALID_SCHEDULE", "First date must be inside the rolling horizon.")
        if db.scalar(select(RecurringSchedule.id).where(RecurringSchedule.tenant_id == tenant_id,
                RecurringSchedule.professional_id == professional.id)) is not None:
            raise error(409, "RECURRING_EXISTS", "This professional already has a saved rule.")
        if (db.scalar(select(func.count()).select_from(RecurringSchedule).where(
                RecurringSchedule.tenant_id == tenant_id)) or 0) >= 100:
            raise error(409, "RULE_LIMIT", "This business has reached its recurring rule limit.")
        policy = RecurringPolicy.model_validate(payload.model_dump(include=set(RecurringPolicy.model_fields)))
        row = RecurringSchedule(id=uuid4(), tenant_id=tenant_id, professional_id=professional.id,
                                branch_id=payload.branch_id, resource_id=payload.resource_id,
                                service_id=service.id, created_by=user_id, policy=policy.model_dump(mode="json"),
                                active=True, next_refresh_at=now)
        try:
            materialize(db, row, tenant, service, now)
        except ValueError as exc:
            raise error(422, "INVALID_SCHEDULE", str(exc)) from exc
        db.add(row)
        db.flush()
        audit(db, tenant_id, user_id, "recurring_created", row.id, {})
        result = recurring_view(row)
        db.commit()
        return result

    @app.post("/api/v1/schedule/recurring/{rule_id}/stop", responses=SERVICE_ERRORS)
    def stop_recurring(rule_id: UUID, user_id: Principal, db: Database,
                       tenant_id: TenantSelector) -> RecurringView:
        staff(db, tenant_id, user_id, {"owner", "manager"})
        row = db.scalar(select(RecurringSchedule).where(RecurringSchedule.id == rule_id,
                                                        RecurringSchedule.tenant_id == tenant_id))
        if row is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if row.active:
            row.active = False
            row.stopped_by = user_id
            row.stopped_at = datetime.now(UTC)
            audit(db, tenant_id, user_id, "recurring_stopped", row.id, {})
        result = recurring_view(row)
        db.commit()
        return result

    def update_rule(rule_id: UUID, user_id: UUID, db: Session, tenant_id: UUID,
                    policy: ReviseRecurring | None) -> RecurringView:
        staff(db, tenant_id, user_id, {"owner", "manager"})
        tenant = tenant_lock(db, tenant_id)
        row = db.scalar(select(RecurringSchedule).where(RecurringSchedule.id == rule_id,
                                                        RecurringSchedule.tenant_id == tenant_id))
        if row is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        service = db.get(Service, row.service_id)
        professional = db.get(Professional, row.professional_id)
        if service is None or professional is None or not service.active or not professional.active:
            raise error(409, "RULE_UNAVAILABLE", "The service and professional must be active.")
        if policy is None and row.active:
            return recurring_view(row)
        now = datetime.now(UTC)
        before = row.policy.copy()
        old_assignment = SlotAssignment(branch_id=row.branch_id, resource_id=row.resource_id)
        if policy is not None:
            today = now.astimezone(ZoneInfo(tenant.timezone)).date()
            if policy.first_date > today + timedelta(days=policy.horizon_days - 1):
                raise error(422, "INVALID_SCHEDULE", "First date must not exceed the rolling horizon.")
            row.policy = policy.model_dump(mode="json", include=set(RecurringPolicy.model_fields))
            if "branch_id" in policy.model_fields_set:
                if row.branch_id != policy.branch_id:
                    row.resource_id = None
                row.branch_id = policy.branch_id
            if "resource_id" in policy.model_fields_set:
                row.resource_id = policy.resource_id
        validate_assignment(db, tenant_id, row.branch_id, row.resource_id)
        # Edits are prospective only. Never remove published capacity or bookings.
        # A stopped rule remains stopped after edit; resume is an explicit operation.
        try:
            if row.active or policy is None:
                materialize(db, row, tenant, service, now)
            else:
                from .recurring import plan_rolling
                plan_rolling(RecurringPolicy.model_validate(row.policy), now,
                             ZoneInfo(tenant.timezone), service.duration_min)
        except ValueError as exc:
            raise error(422, "INVALID_SCHEDULE", str(exc)) from exc
        if policy is None:
            row.active = True
            row.stopped_at = None
            row.stopped_by = None
        audit(db, tenant_id, user_id, "recurring_resumed" if policy is None else "recurring_revised",
              row.id, {} if policy is None else {
                  "previous": before | old_assignment.model_dump(mode="json"),
                  "next": row.policy | SlotAssignment(branch_id=row.branch_id,
                                                      resource_id=row.resource_id).model_dump(mode="json"),
              })
        result = recurring_view(row)
        db.commit()
        return result

    @app.post("/api/v1/schedule/recurring/{rule_id}/resume", responses=SERVICE_ERRORS)
    def resume_recurring(rule_id: UUID, user_id: Principal, db: Database,
                         tenant_id: TenantSelector) -> RecurringView:
        return update_rule(rule_id, user_id, db, tenant_id, None)

    @app.patch("/api/v1/schedule/recurring/{rule_id}", responses=SERVICE_ERRORS)
    def revise_recurring(rule_id: UUID, payload: ReviseRecurring, user_id: Principal, db: Database,
                         tenant_id: TenantSelector) -> RecurringView:
        return update_rule(rule_id, user_id, db, tenant_id, payload)

    @app.post("/api/v1/schedule/slots/generate", status_code=201, responses=SERVICE_ERRORS)
    def generate_slots(payload: GenerateSlots, user_id: Principal, db: Database,
                       tenant_id: TenantSelector) -> GeneratedSlots:
        staff(db, tenant_id, user_id, {"owner", "manager"})
        tenant = tenant_lock(db, tenant_id)
        validate_assignment(db, tenant_id, payload.branch_id, payload.resource_id)
        service = db.scalar(select(Service).where(Service.id == payload.service_id,
                                                 Service.tenant_id == tenant_id, Service.active))
        professional = db.scalar(select(Professional).where(Professional.id == payload.professional_id,
                                                            Professional.tenant_id == tenant_id, Professional.active))
        if service is None or professional is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        now = datetime.now(UTC)
        if payload.last_date > now.date() + timedelta(days=365) or service.duration_min > 1440:
            raise error(422, "INVALID_SLOT", "Generate dates within one year and services up to 24 hours.")
        try:
            planned = generate_intervals(payload.first_date, payload.last_date, payload.opens, payload.closes,
                                         set(payload.weekdays), ZoneInfo(tenant.timezone), service.duration_min,
                                         payload.buffer_min, payload.break_start, payload.break_end,
                                         effective_walk_in_frequency(service.mode, payload.walk_in_every))
        except ValueError as exc:
            raise error(422, "INVALID_SCHEDULE", str(exc)) from exc
        future = [(start, end, allocation) for start, end, allocation in planned if start > now]
        if not future:
            raise error(422, "INVALID_SCHEDULE", "No future intervals fit the selected working hours.")
        zone = ZoneInfo(tenant.timezone)
        first, last = window_days(future[0][0], future[-1][1], zone)
        closed = closure_days(db, tenant_id, first, last)
        if any(allocation == "appointment" and hits_closure(start, end, zone, closed)
               for start, end, allocation in future):
            raise error(409, "APPOINTMENT_DATE_CLOSED", "The batch includes a closed appointment date.")
        existing = list(db.scalars(occupied_slots(tenant_id, professional.id, payload.resource_id,
                                                 future[0][0], future[-1][1])))
        created = reused = 0
        for start, end, allocation in future:
            matches = [s for s in existing if overlaps(start, end, s.starts_at, s.ends_at)]
            if matches:
                if len(matches) == 1 and same_slot(
                    matches[0], professional.id, service.id, payload.branch_id, payload.resource_id,
                    start, end, allocation, service.duration_min, payload.buffer_min,
                ):
                    reused += 1
                    continue
                raise error(409, "OVERLAPPING_SLOT", "Existing reservation conflicts; no new intervals were saved.")
            db.add(ScheduleSlot(id=uuid4(), tenant_id=tenant_id, professional_id=professional.id,
                                branch_id=payload.branch_id, resource_id=payload.resource_id,
                                service_id=service.id, starts_at=start, ends_at=end, duration_min=service.duration_min,
                                buffer_min=payload.buffer_min, allocation=allocation, published=allocation == "appointment"))
            created += 1
        db.commit()
        return GeneratedSlots(created=created, existing=reused, skipped_past=len(planned) - len(future))

    @app.post("/api/v1/schedule/professionals", status_code=201, responses=SERVICE_ERRORS)
    def create_professional(payload: NewProfessional, user_id: Principal, db: Database,
                            tenant_id: TenantSelector) -> ProfessionalView:
        staff(db, tenant_id, user_id, {"owner", "manager"})
        row = Professional(id=uuid4(), tenant_id=tenant_id, **payload.model_dump())
        db.add(row)
        db.commit()
        return ProfessionalView(id=row.id, name=row.name, specialty=row.specialty)

    @app.get("/api/v1/schedule/professionals", responses=SERVICE_ERRORS)
    def professionals(user_id: Principal, db: Database, tenant_id: TenantSelector) -> list[ProfessionalView]:
        staff(db, tenant_id, user_id, operators)
        return [ProfessionalView(id=p.id, name=p.name, specialty=p.specialty) for p in db.scalars(
            select(Professional).where(Professional.tenant_id == tenant_id, Professional.active)
            .order_by(Professional.name, Professional.id).limit(100))]

    def walk_in_gap_context(db: Session, tenant_id: UUID, payload: WalkInGapRequest) -> tuple[Tenant, Service]:
        validate_assignment(db, tenant_id, payload.branch_id, payload.resource_id)
        tenant = db.get(Tenant, tenant_id)
        service = db.scalar(select(Service).where(Service.id == payload.service_id,
                                                 Service.tenant_id == tenant_id, Service.active))
        professional = db.scalar(select(Professional.id).where(Professional.id == payload.professional_id,
                                                               Professional.tenant_id == tenant_id, Professional.active))
        if tenant is None or service is None or professional is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if not allocation_allowed(service.mode, "walk_in"):
            raise error(409, "SERVICE_MODE_CONFLICT", "This service accepts appointments only.")
        return tenant, service

    def calculate_walk_in_gap(db: Session, tenant: Tenant, service: Service,
                              payload: WalkInGapRequest, now: datetime, *,
                              respect_disruptions: bool = False) -> WalkInGapView:
        tenant_id = tenant.id
        start = payload.window_start.astimezone(UTC)
        end = payload.window_end.astimezone(UTC)
        zone = ZoneInfo(tenant.timezone)
        if not now < start < end <= now + timedelta(days=7) or end-start > timedelta(hours=8) or (
            start.astimezone(zone).date() != (end-timedelta(microseconds=1)).astimezone(zone).date()
        ):
            raise error(422, "INVALID_GAP_WINDOW", "Choose one future business-day window up to eight hours.")
        ongoing = select(ScheduleBooking.id).join(ScheduleSlot, (
            (ScheduleSlot.tenant_id == ScheduleBooking.tenant_id) & (ScheduleSlot.id == ScheduleBooking.slot_id)
        )).where(ScheduleBooking.tenant_id == tenant_id, ScheduleBooking.status.in_(("checked_in", "serving")),
                 ScheduleSlot.starts_at <= now)
        scope = ScheduleSlot.professional_id == payload.professional_id
        if payload.resource_id is not None:
            scope = scope | (ScheduleSlot.resource_id == payload.resource_id)
        if db.scalar(ongoing.where(scope).exists().select()):
            return WalkInGapView(state="active_service")
        conflicts = db.execute(occupied_slots(tenant_id, payload.professional_id, payload.resource_id, start, end)
            .with_only_columns(ScheduleSlot.starts_at, ScheduleSlot.ends_at)
            .order_by(ScheduleSlot.starts_at, ScheduleSlot.ends_at).limit(201)).tuples().all()
        if len(conflicts) > 200:
            return WalkInGapView(state="unavailable")
        if respect_disruptions:
            incident = ScheduleDisruption
            subject = (incident.cause == "staff_absence") & (incident.professional_id == payload.professional_id)
            if payload.branch_id is not None:
                subject = subject | ((incident.cause == "branch_closure") & (incident.branch_id == payload.branch_id))
            if payload.resource_id is not None:
                subject = subject | ((incident.cause == "equipment_failure") & (incident.branch_id == payload.branch_id)
                                     & (incident.resource_id == payload.resource_id))
            blocks = db.execute(select(incident.start_at, incident.end_at).where(
                incident.tenant_id == tenant_id, incident.blocks_appointments, incident.resolved_at.is_(None),
                incident.start_at < end, incident.end_at > start, subject,
            ).limit(201)).tuples().all()
            if len(conflicts) + len(blocks) > 200:
                return WalkInGapView(state="unavailable")
            conflicts = sorted([*conflicts, *blocks])
        duration = timedelta(minutes=service.duration_min + payload.buffer_min)
        result = first_walk_in_gap(start, end, duration, conflicts)
        if result is None:
            return WalkInGapView(state="no_fit")
        return WalkInGapView(state="candidate", starts_at=result, ends_at=result + duration)

    AUTO_WALK_IN_ROUTE = "/api/v1/queue/sessions/{session_id}/auto-walk-in"

    def auto_lane(db: Session, tenant_id: UUID, session_id: UUID) -> LiveQueueSession:
        lane = db.scalar(select(LiveQueueSession).where(LiveQueueSession.tenant_id == tenant_id,
                                                        LiveQueueSession.id == session_id))
        if lane is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        return lane

    @app.get(AUTO_WALK_IN_ROUTE, responses=SERVICE_ERRORS)
    def read_auto_walk_in(session_id: UUID, user_id: Principal, db: Database,
                          tenant_id: TenantSelector, response: Response) -> AutoWalkInView | None:
        if service_role(db, tenant_id, user_id, lock=False) not in {"owner", "manager"}:
            raise error(403, "PERMISSION_DENIED", "Only managers and owners may review this policy.")
        response.headers["Cache-Control"] = "private, no-store"
        auto_lane(db, tenant_id, session_id)
        policy = db.get(AutoWalkInPolicy, (tenant_id, session_id))
        return auto_policy_view(policy) if policy is not None else None

    @app.put(AUTO_WALK_IN_ROUTE, responses=SERVICE_ERRORS)
    def approve_auto_walk_in(session_id: UUID, payload: ApproveAutoWalkIn, user_id: Principal,
                             db: Database, tenant_id: TenantSelector) -> AutoWalkInView:
        staff(db, tenant_id, user_id, {"owner", "manager"})
        lane = auto_lane(db, tenant_id, session_id)
        policy = db.get(AutoWalkInPolicy, (tenant_id, session_id))
        version = policy.version if policy is not None else 0
        if version != payload.expected_version:
            raise error(409, "STALE_VERSION", "Refresh the approved window before saving.")
        gap_input = WalkInGapRequest(service_id=lane.service_id, **payload.model_dump(exclude={"budget","expected_version"}))
        tenant, _ = walk_in_gap_context(db, tenant_id, gap_input)
        now = datetime.now(UTC)
        zone = ZoneInfo(tenant.timezone)
        start, end = payload.window_start.astimezone(UTC), payload.window_end.astimezone(UTC)
        today = now.astimezone(zone).date()
        if (lane.status != "open" or lane.business_date != today or not start < end or end <= now
                or end-start > timedelta(hours=8) or start.astimezone(zone).date() != today
                or (end-timedelta(microseconds=1)).astimezone(zone).date() != today):
            raise error(422, "INVALID_GAP_WINDOW", "Choose a current or upcoming window in today's open queue.")
        fields = payload.model_dump(exclude={"expected_version"})
        if policy is None:
            policy = AutoWalkInPolicy(tenant_id=tenant_id, session_id=session_id)
            db.add(policy)
        for name, value in fields.items():
            setattr(policy, name, value)
        policy.approved_by, policy.version, policy.used, policy.enabled = user_id, version + 1, 0, True
        audit(db, tenant_id, user_id, "auto_walk_in_approved", session_id,
              {"version": policy.version, "budget": policy.budget})
        result = auto_policy_view(policy)
        db.commit()
        return result

    @app.patch(AUTO_WALK_IN_ROUTE + "/stop", responses=SERVICE_ERRORS)
    def stop_auto_walk_in(session_id: UUID, payload: StopAutoWalkIn, user_id: Principal,
                          db: Database, tenant_id: TenantSelector) -> AutoWalkInView:
        staff(db, tenant_id, user_id, {"owner", "manager"})
        auto_lane(db, tenant_id, session_id)
        policy = db.get(AutoWalkInPolicy, (tenant_id, session_id))
        if policy is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if policy.version != payload.expected_version:
            raise error(409, "STALE_VERSION", "Refresh the approved window before stopping it.")
        if policy.enabled:
            policy.enabled = False
            policy.version += 1
            audit(db, tenant_id, user_id, "auto_walk_in_stopped", session_id, {"version": policy.version})
        result = auto_policy_view(policy)
        db.commit()
        return result

    def acquire_auto_reserve(db: Session, tenant: Tenant, lane: LiveQueueSession, user_id: UUID,
                             version: int, now: datetime) -> ScheduleSlot:
        tenant_id = tenant.id
        policy = db.get(AutoWalkInPolicy, (tenant_id, lane.id))
        if policy is None or policy.version != version or not auto_policy_active(policy, now):
            raise error(409, "AUTO_WALK_IN_UNAVAILABLE", "Refresh the queue. No approved automatic capacity is available.")
        day_end = datetime.combine(lane.business_date + timedelta(days=1), time.min, ZoneInfo(tenant.timezone))
        if db.execute(available_walk_in_reserves(tenant_id, lane.service_id, now, day_end).limit(1)).first():
            raise error(409, "WALK_IN_RESERVE_REQUIRED", "A reserve is already available. Refresh to select it.")
        start = now + timedelta(seconds=15)
        if start >= policy.window_end:
            raise error(409, "NO_SAFE_WALK_IN_GAP", "The approved window is ending.")
        payload = WalkInGapRequest(professional_id=policy.professional_id, service_id=lane.service_id,
                                   branch_id=policy.branch_id, resource_id=policy.resource_id,
                                   window_start=start, window_end=policy.window_end, buffer_min=policy.buffer_min)
        _, service = walk_in_gap_context(db, tenant_id, payload)
        gap = calculate_walk_in_gap(db, tenant, service, payload, now, respect_disruptions=True)
        if (gap.starts_at is None or gap.ends_at is None or gap.state != "candidate"
                or gap.starts_at > now + timedelta(minutes=15)):
            raise error(409, "NO_SAFE_WALK_IN_GAP", "No safe opening starts within the next 15 minutes.")
        row = ScheduleSlot(id=uuid4(), tenant_id=tenant_id, professional_id=policy.professional_id,
                           service_id=lane.service_id, branch_id=policy.branch_id, resource_id=policy.resource_id,
                           starts_at=gap.starts_at, ends_at=gap.ends_at, duration_min=service.duration_min,
                           buffer_min=policy.buffer_min, allocation="walk_in", published=False)
        policy.used += 1
        db.add(row)
        db.flush()
        audit(db, tenant_id, user_id, "auto_walk_in_reserved", row.id,
              {"session_id": str(lane.id), "policy_version": policy.version, "approved_by": str(policy.approved_by)})
        return row

    @app.post("/api/v1/schedule/walk-in-gap-preview", responses=SERVICE_ERRORS)
    def walk_in_gap_preview(payload: WalkInGapRequest, user_id: Principal, db: Database,
                            tenant_id: TenantSelector, response: Response) -> WalkInGapView:
        permitted = {"owner", "manager"} if payload.branch_id or payload.resource_id else operators
        if service_role(db, tenant_id, user_id, lock=False) not in permitted:
            raise error(403, "PERMISSION_DENIED", "Only authorized staff can preview schedule gaps.")
        response.headers["Cache-Control"] = "private, no-store"
        tenant, service = walk_in_gap_context(db, tenant_id, payload)
        return calculate_walk_in_gap(db, tenant, service, payload, datetime.now(UTC))

    @app.post("/api/v1/schedule/walk-in-gap-reserve", status_code=201, responses=SERVICE_ERRORS)
    def reserve_walk_in_gap(payload: ReserveWalkInGap, user_id: Principal, db: Database,
                            tenant_id: TenantSelector, response: Response) -> SlotView:
        # Same tenant lock as appointment writes, queue changes, inventory and policy edits.
        staff(db, tenant_id, user_id, {"owner", "manager"})
        response.headers["Cache-Control"] = "private, no-store"
        if not payload.confirm_one_reserve:
            raise error(422, "RESERVE_CONFIRMATION_REQUIRED", "Confirm one walk-in reserve for this window.")
        tenant, service = walk_in_gap_context(db, tenant_id, payload)
        now = datetime.now(UTC)
        zone = ZoneInfo(tenant.timezone)
        today = now.astimezone(zone).date()
        if payload.window_start.astimezone(zone).date() != today:
            raise error(422, "CURRENT_QUEUE_WINDOW_REQUIRED", "Choose a working window in today's queue.")
        lane = db.scalar(select(LiveQueueSession).where(
            LiveQueueSession.tenant_id == tenant_id, LiveQueueSession.service_id == service.id,
            LiveQueueSession.business_date == today, LiveQueueSession.status == "open",
        ))
        waiting = lane is not None and bool(db.scalar(select(exists().where(
            LiveQueueToken.tenant_id == tenant_id, LiveQueueToken.session_id == lane.id,
            LiveQueueToken.status == "waiting",
        ))))
        if lane is None or not waiting:
            raise error(409, "QUEUE_RESERVE_NOT_NEEDED", "Open today's queue with a waiting ticket first.")
        day_end = datetime.combine(today + timedelta(days=1), time.min, zone)
        guidance = dispatch_guidance(db, tenant_id, service.id, queue_status="open",
                                     has_waiting=True, now=now, day_end=day_end)
        if guidance.state != "no_eligible_reserve":
            raise error(409, "QUEUE_RESERVE_NOT_NEEDED", "Refresh the queue. It needs a staffed counter and no existing reserve.")
        gap = calculate_walk_in_gap(db, tenant, service, payload, now)
        if gap.state != "candidate" or gap.starts_at is None or gap.ends_at is None:
            raise error(409, "NO_SAFE_WALK_IN_GAP", "No safe opening is available within this working window.")
        row = ScheduleSlot(id=uuid4(), tenant_id=tenant_id, professional_id=payload.professional_id,
                           service_id=service.id, branch_id=payload.branch_id, resource_id=payload.resource_id,
                           starts_at=gap.starts_at, ends_at=gap.ends_at, duration_min=service.duration_min,
                           buffer_min=payload.buffer_min, allocation="walk_in", published=False)
        db.add(row)
        db.flush()
        audit(db, tenant_id, user_id, "walk_in_gap_reserved", row.id, {"session_id": str(lane.id)})
        result = slot_view(db, row)
        db.commit()
        return result

    @app.post("/api/v1/schedule/slots", status_code=201, responses=SERVICE_ERRORS)
    def create_slot(payload: NewSlot, user_id: Principal, db: Database, tenant_id: TenantSelector) -> SlotView:
        assignment_requested = payload.branch_id is not None or payload.resource_id is not None
        staff(db, tenant_id, user_id, {"owner", "manager"} if assignment_requested else operators)
        validate_assignment(db, tenant_id, payload.branch_id, payload.resource_id)
        service = db.scalar(select(Service).where(Service.id == payload.service_id,
                                                 Service.tenant_id == tenant_id, Service.active))
        professional = db.scalar(select(Professional).where(Professional.id == payload.professional_id,
                                                            Professional.tenant_id == tenant_id, Professional.active))
        if service is None or professional is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        now = datetime.now(UTC)
        start = payload.starts_at.astimezone(UTC)
        if start <= now or start > now + timedelta(days=366) or service.duration_min > 1440:
            raise error(422, "INVALID_SLOT", "Choose a future slot within one year and a service up to 24 hours.")
        if payload.published and payload.allocation != "appointment":
            raise error(422, "INVALID_SLOT", "Only appointment slots can be published.")
        if not allocation_allowed(service.mode, payload.allocation):
            raise error(409, "SERVICE_MODE_CONFLICT", "This type of slot is unavailable for the current service mode.")
        end = start + timedelta(minutes=service.duration_min + payload.buffer_min)
        if payload.allocation == "appointment" and appointment_closed(db, tenant_lock(db, tenant_id), start, end):
            raise error(409, "APPOINTMENT_DATE_CLOSED", "This appointment date is closed.")
        conflict = db.scalar(select(occupied_slots(tenant_id, professional.id, payload.resource_id, start, end).exists()))
        if conflict:
            raise error(409, "OVERLAPPING_SLOT", "The professional or resource already has a reserved interval.")
        slot = ScheduleSlot(id=uuid4(), tenant_id=tenant_id, professional_id=professional.id, service_id=service.id,
                            branch_id=payload.branch_id, resource_id=payload.resource_id,
                            starts_at=start, ends_at=end, duration_min=service.duration_min,
                            buffer_min=payload.buffer_min, allocation=payload.allocation, published=payload.published)
        db.add(slot)
        db.flush()
        result = slot_view(db, slot)
        db.commit()
        return result

    @app.get("/api/v1/schedule/slots", responses=SERVICE_ERRORS)
    def slots(user_id: Principal, db: Database, tenant_id: TenantSelector, day: date | None = None,
              limit: Annotated[int, Query(ge=1, le=100)] = 100,
              offset: Annotated[int, Query(ge=0, le=5000)] = 0) -> list[SlotView]:
        staff(db, tenant_id, user_id, operators)
        query = select(ScheduleSlot).where(ScheduleSlot.tenant_id == tenant_id)
        if day is None:
            query = query.where(ScheduleSlot.ends_at >= datetime.now(UTC))
        else:
            tenant = db.get(Tenant, tenant_id)
            assert tenant is not None
            zone = ZoneInfo(tenant.timezone)
            today = datetime.now(UTC).astimezone(zone).date()
            if not today - timedelta(days=366) <= day <= today + timedelta(days=366):
                return []
            begin = datetime.combine(day, time.min, zone).astimezone(UTC)
            end = datetime.combine(day + timedelta(days=1), time.min, zone).astimezone(UTC)
            query = query.where(ScheduleSlot.starts_at >= begin, ScheduleSlot.starts_at < end)
        return slot_views(db, list(db.scalars(query.order_by(
            ScheduleSlot.starts_at, ScheduleSlot.id).offset(offset).limit(limit))))

    @app.get("/api/v1/schedule/reception-walk-ins/slots", responses=SERVICE_ERRORS)
    def reception_walk_in_slots(user_id: Principal, db: Database, tenant_id: TenantSelector) -> list[SlotView]:
        staff(db, tenant_id, user_id, operators)
        tenant = tenant_lock(db, tenant_id)
        now = datetime.now(UTC)
        zone = ZoneInfo(tenant.timezone)
        tomorrow = now.astimezone(zone).date() + timedelta(days=1)
        end = datetime.combine(tomorrow, time.min, zone).astimezone(UTC)
        query = (select(ScheduleSlot).join(Service, Service.id == ScheduleSlot.service_id)
                 .join(Professional, Professional.id == ScheduleSlot.professional_id)
                 .where(ScheduleSlot.tenant_id == tenant_id, ScheduleSlot.allocation == "walk_in",
                        ScheduleSlot.starts_at > now, ScheduleSlot.starts_at < end, Service.active,
                        Service.mode != "appointment_only", Professional.active,
                        ~exists().where(ScheduleBooking.slot_id == ScheduleSlot.id,
                                        ScheduleBooking.status.not_in(RELEASED))))
        return slot_views(db, list(db.scalars(query.order_by(
            ScheduleSlot.starts_at, ScheduleSlot.id).limit(40))))

    def has_existing_overlap(db: Session, customer_id: UUID, dependent_id: UUID | None,
                             slot: ScheduleSlot) -> bool:
        return bool(db.scalar(select(exists().where(
            ScheduleBooking.slot_id == ScheduleSlot.id, ScheduleBooking.customer_id == customer_id,
            ScheduleBooking.dependent_id == dependent_id, ScheduleBooking.status.in_(ACTIVE),
            ScheduleSlot.starts_at < slot.ends_at,
            (ScheduleSlot.ends_at > slot.starts_at) | (ScheduleBooking.expected_end > slot.starts_at),
        ))))

    def require_account_capacity(db: Session, customer_id: UUID, requested: int, now: datetime) -> None:
        count = db.scalar(select(func.count()).select_from(ScheduleBooking).join(
            ScheduleSlot, ScheduleSlot.id == ScheduleBooking.slot_id).where(
            ScheduleBooking.customer_id == customer_id, ScheduleBooking.status.in_(ACTIVE),
            (ScheduleSlot.ends_at > now) | (ScheduleBooking.expected_end > now))) or 0
        if count + requested > MAX_ACTIVE_CUSTOMER_APPOINTMENTS:
            raise error(429, "ACTIVE_BOOKING_LIMIT", "Maximum five active upcoming reservations reached.")

    def allocate_tokens(db: Session, tenant_id: UUID, count: int) -> int:
        last = db.execute(update(Tenant).where(Tenant.id == tenant_id)
                          .values(last_booking_token=Tenant.last_booking_token + count)
                          .returning(Tenant.last_booking_token)).scalar_one()
        return last - count + 1

    def book(payload: NewBooking, user_id: UUID, db: Session, key: str,
             tenant_id: UUID | None, *, arrived_walk_in: bool = False,
             offer_id: UUID | None = None, offer_version: int | None = None,
             original_id: UUID | None = None, original_version: int | None = None,
             proposal_id: UUID | None = None, dependent_id: UUID | None = None) -> BookingView:
        # Serialize self-bookings for this account across tenants before acquiring a tenant lock.
        # This protects overlapping reservations even when the requests target different businesses.
        if tenant_id is None:
            advisory_lock(db, [customer_booking_lock(user_id)])
        # Resolve only tenant ID first, then take the tenant lock before reading mutable state.
        target_tenant = tenant_id
        if original_id is not None:
            target_tenant = db.scalar(select(ScheduleBooking.tenant_id).where(
                ScheduleBooking.id == original_id, ScheduleBooking.customer_id == user_id))
            if target_tenant is None:
                raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        lookup = get_slot(db, payload.slot_id, target_tenant)
        selected_tenant = lookup.tenant_id
        if (tenant_id is None and offer_id is None and proposal_id is None
                and (not lookup.published or lookup.allocation != "appointment")):
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        db.expire(lookup)
        selected_business = None
        tenant_started_ns = tenant_acquired_ns = None
        if tenant_id is None:
            if offer_id is None and original_id is None and proposal_id is None:
                tenant_started_ns = booking_timing_checkpoint()
            selected_business = tenant_lock(db, selected_tenant)
            if tenant_started_ns is not None:
                tenant_acquired_ns = booking_timing_checkpoint()
        else:
            staff(db, selected_tenant, user_id, operators)
        slot = get_slot(db, payload.slot_id, selected_tenant)
        source = "self" if tenant_id is None else "reception"
        operation = "reception-walk-in:" if arrived_walk_in else source
        if offer_id is not None:
            operation = f"appointment-offer:{offer_id}:{offer_version}:"
        if original_id is not None:
            explicit_deadline = "deadline" in payload.model_fields_set
            operation = f"self-reschedule:{original_id}:{original_version}:{explicit_deadline}:"
        if proposal_id is not None:
            operation += f"proposal:{proposal_id}:"
        if dependent_id is not None:
            operation += f":dependent:{dependent_id}:"
        fingerprint = hashlib.sha256((operation + payload.model_dump_json()).encode()).hexdigest()
        previous = db.scalar(select(ScheduleBooking).where(ScheduleBooking.tenant_id == selected_tenant,
                                                           ScheduleBooking.actor_id == user_id,
                                                           ScheduleBooking.idempotency_key == key))
        if previous is not None:
            if previous.request_hash != fingerprint:
                raise error(409, "IDEMPOTENCY_CONFLICT", "Idempotency key was used for another request.")
            return booking_view(db, previous, customer_id=user_id if source == "self" else None)
        if dependent_id is not None:
            profile = db.get(DependentProfile, dependent_id)
            if profile is None or profile.owner_id != user_id or profile.archived_at is not None:
                raise error(404, "RESOURCE_NOT_FOUND", "Dependent profile unavailable.")
        if source == "self" and (not slot.published or slot.allocation != "appointment"):
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if arrived_walk_in:
            tenant = tenant_lock(db, selected_tenant)
            zone = ZoneInfo(tenant.timezone)
            if slot.allocation != "walk_in" or slot.starts_at.astimezone(zone).date() != datetime.now(UTC).astimezone(zone).date():
                raise error(409, "WALK_IN_RESERVE_REQUIRED", "Choose a walk-in reserve for today's business date.")
        proposal = None
        if proposal_id is not None:
            proposal = customer_proposal(db, proposal_id, user_id, for_update=True)
            if (proposal.tenant_id != selected_tenant or proposal.booking_id != original_id
                    or proposal.slot_id != slot.id or proposal.booking_version != original_version):
                raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
            require_pending_proposal(proposal)
        original = None
        deadline = payload.deadline
        if original_id is not None:
            original = db.scalar(select(ScheduleBooking).where(
                ScheduleBooking.id == original_id, ScheduleBooking.tenant_id == selected_tenant,
                ScheduleBooking.customer_id == user_id).with_for_update())
            assert original is not None
            if original.version != original_version:
                raise error(409, "STALE_VERSION", "Refresh booking before retrying.")
            original_slot = get_slot(db, original.slot_id, selected_tenant)
            if (original.status != "confirmed" or original.source != "self" or original.live_queue_token_id
                    or original_slot.allocation != "appointment" or original_slot.starts_at <= datetime.now(UTC)):
                raise error(409, "RESCHEDULE_NOT_ALLOWED", "Only an upcoming confirmed appointment can be moved.")
            if slot.id == original_slot.id or slot.service_id != original_slot.service_id:
                raise error(422, "INVALID_REPLACEMENT", "Choose a different time for the same service.")
            if "deadline" not in payload.model_fields_set:
                deadline = original.deadline
            # Nothing is committed until the replacement has passed the regular booking checks.
            original.status = "cancelled"
            original.version += 1
            dependent_id = original.dependent_id
            db.flush()
        offer = None
        waitlist_row = None
        if offer_id is not None:
            lock_offer_customer(db, user_id)
            offer = offer_booking_snapshot(db, offer_id, user_id, tenant_id=selected_tenant)
            if offer is None or offer.slot_id != slot.id or offer.service_id != slot.service_id:
                raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
            now = datetime.now(UTC)
            if offer.status == "expired" or offer.expires_at <= now:
                raise error(409, "OFFER_EXPIRED", "This offer has expired.")
            if offer.status != "offered":
                raise error(409, "OFFER_NOT_ACTIVE", "This offer is no longer active.")
            if offer_version != offer.version:
                raise error(409, "STALE_VERSION", "Refresh the offer before retrying.")
            assert selected_business is not None
            waitlist_row = db.scalar(select(AppointmentWaitlist).where(
                AppointmentWaitlist.id == offer.waitlist_id, AppointmentWaitlist.tenant_id == selected_tenant,
                AppointmentWaitlist.service_id == slot.service_id, AppointmentWaitlist.customer_id == user_id,
                AppointmentWaitlist.status == "waiting",
                AppointmentWaitlist.day == slot.starts_at.astimezone(ZoneInfo(selected_business.timezone)).date(),
            ))
            if waitlist_row is None:
                raise error(409, "OFFER_NOT_ACTIVE", "This offer is no longer active.")
        service = db.get(Service, slot.service_id)
        if service is None or not allocation_allowed(service.mode, slot.allocation):
            if source == "self":
                raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
            raise error(409, "SERVICE_MODE_CONFLICT", "This type of booking is unavailable for the current service mode.")
        # Inventory changes take the same tenant lock. Recheck after replay,
        # so archived assignments cannot take new bookings or invalidate already-committed receipts.
        if not assignment_active(db, selected_tenant, slot.branch_id, slot.resource_id):
            raise error(409, "SLOT_UNAVAILABLE", "The appointment location or resource is unavailable.")
        view = slot_view(db, slot, exclude_offer_id=offer_id)
        if not view.available:
            raise error(409, "SLOT_UNAVAILABLE", "This slot is no longer available.")
        if source == "self":
            if has_existing_overlap(db, user_id, dependent_id, slot):
                raise error(409, "CUSTOMER_OVERLAP", "This attendee already has an overlapping reservation.")
            require_account_capacity(db, user_id, 1, datetime.now(UTC))
        if deadline is not None and deadline <= slot.starts_at:
            raise error(422, "INVALID_DEADLINE", "Deadline must be after the booked start.")
        if deadline is not None and view.upper_finish > deadline and not payload.accept_risk:
            raise error(409, "DEADLINE_RISK", "Estimated completion may exceed the deadline. Select another slot or accept the risk.")
        if original is not None and original.group_id is not None:
            validate_group_replacement(db, original, slot, view)
        if offer is not None and offer.expires_at <= datetime.now(UTC):
            raise error(409, "OFFER_EXPIRED", "This offer has expired.")
        if proposal is not None:
            require_pending_proposal(proposal)
        # Allocation rolls back with the booking and survives gaps in booking history.
        number = allocate_tokens(db, selected_tenant, 1)
        group_id = group_position = None
        if original is not None and original.group_id is not None:
            group_id, group_position = original.group_id, original.group_position
            original.group_id = original.group_position = None
            db.flush()
        row = ScheduleBooking(id=uuid4(), tenant_id=selected_tenant, slot_id=slot.id, actor_id=user_id,
                              token_number=number,
                              customer_id=user_id if source == "self" else None, source=source,
                              dependent_id=dependent_id,
                              group_id=group_id, group_position=group_position,
                              idempotency_key=key, request_hash=fingerprint,
                              status="checked_in" if arrived_walk_in else "confirmed",
                              deadline=deadline, version=1)
        db.add(row)
        db.flush()
        if offer is not None and waitlist_row is not None:
            offer.status = "accepted"
            offer.booking_id = row.id
            offer.version += 1
            waitlist_row.status = "fulfilled"
            waitlist_row.version += 1
        if proposal is not None:
            proposal.status = "accepted"
            audit(db, selected_tenant, user_id, "reschedule_proposal_accepted", proposal.id,
                  {"booking_id": str(proposal.booking_id), "replacement_booking_id": str(row.id)})
        if original is not None:
            db.add(ScheduleEvent(tenant_id=selected_tenant, actor_id=user_id, booking_id=original.id,
                                 action="rescheduled_from", version=original.version))
        db.add(ScheduleEvent(tenant_id=selected_tenant, actor_id=user_id, booking_id=row.id,
                             action="rescheduled_to" if original is not None else "book_walk_in" if arrived_walk_in
                             else "book", version=1))
        result = booking_view(db, row, customer_id=user_id if source == "self" else None)
        db.commit()
        if tenant_started_ns is not None and tenant_acquired_ns is not None:
            record_committed_booking_timing(tenant_started_ns, tenant_acquired_ns)
        return result

    def assigned_counter(db: Session, tenant_id: UUID, user_id: UUID, counter_id: UUID,
       ) -> None:
        role = service_role(db, tenant_id, user_id)
        if role not in operators | {"counter_staff"} or db.get(
            CounterAssignment, (tenant_id, counter_id, user_id)
        ) is None:
            raise error(403, "COUNTER_ASSIGNMENT_REQUIRED", "An active assignment to this counter is required.")

    @app.get("/api/v1/queue/sessions/{session_id}/dispatch-options", responses=SERVICE_ERRORS)
    def dispatch_options(session_id: UUID, user_id: Principal, db: Database,
                         tenant_id: TenantSelector) -> DispatchOptions:
        role = service_role(db, tenant_id, user_id, lock=False)
        if role not in operators | {"counter_staff"}:
            raise error(403, "PERMISSION_DENIED", "Permission denied.")
        lane = db.scalar(select(LiveQueueSession).where(
            LiveQueueSession.tenant_id == tenant_id, LiveQueueSession.id == session_id))
        if lane is not None and role == "counter_staff" and not db.scalar(select(exists().where(
            CounterAssignment.tenant_id == tenant_id, CounterAssignment.user_id == user_id,
            ServiceCounter.id == CounterAssignment.counter_id, ServiceCounter.tenant_id == tenant_id,
            ServiceCounter.service_id == lane.service_id,
        ))):
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        tenant = db.get(Tenant, tenant_id)
        if lane is None or tenant is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        require_queue_service(db, tenant_id, lane.service_id)
        result = DispatchOptions(counters=[], slots=[], timezone=tenant.timezone)
        now = datetime.now(UTC)
        zone = ZoneInfo(tenant.timezone)
        if lane.status != "open" or lane.business_date != now.astimezone(zone).date():
            return result
        counters = select(ServiceCounter).join(CounterAssignment, (
            (CounterAssignment.tenant_id == ServiceCounter.tenant_id)
            & (CounterAssignment.counter_id == ServiceCounter.id)
        )).where(ServiceCounter.tenant_id == tenant_id, ServiceCounter.service_id == lane.service_id,
                CounterAssignment.user_id == user_id, ~exists().where(
                    ScheduleBooking.tenant_id == tenant_id, ScheduleBooking.counter_id == ServiceCounter.id,
                    ScheduleBooking.status.in_(ACTIVE))).order_by(ServiceCounter.name_key).limit(100)
        result.counters = [DispatchCounterView(id=row.id, name=row.name) for row in db.scalars(counters)]
        if not result.counters:
            return result
        day_end = datetime.combine(lane.business_date + timedelta(days=1), time.min, zone)
        slots = available_walk_in_reserves(tenant_id, lane.service_id, now, day_end).limit(100)
        result.slots = [DispatchSlotView(id=slot, professional=name, starts_at=start)
                        for slot, name, start in db.execute(slots)]
        if not result.slots:
            policy = db.get(AutoWalkInPolicy, (tenant_id, lane.id))
            if policy is not None and auto_policy_active(policy, now):
                result.auto_reserve_version = policy.version
        return result

    @app.post("/api/v1/queue/sessions/{session_id}/call-next", status_code=201, responses=SERVICE_ERRORS)
    def dispatch_walk_in(session_id: UUID, payload: DispatchWalkIn, user_id: Principal, db: Database,
                         tenant_id: TenantSelector, key: Key) -> BookingView:
        # Tenant lock is shared with issue/cancel, slot checkout, staff revocation and booking actions.
        if service_role(db, tenant_id, user_id) not in operators | {"counter_staff"}:
            raise error(403, "PERMISSION_DENIED", "Permission denied.")
        lane = db.scalar(select(LiveQueueSession).where(
            LiveQueueSession.tenant_id == tenant_id, LiveQueueSession.id == session_id))
        counter = db.scalar(select(ServiceCounter).where(ServiceCounter.tenant_id == tenant_id,
            ServiceCounter.id == payload.counter_id))
        if lane is None or counter is None or lane.service_id != counter.service_id:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        assigned_counter(db, tenant_id, user_id, counter.id)
        if (payload.slot_id is None) == (payload.auto_reserve_version is None):
            raise error(422, "INVALID_DISPATCH_CAPACITY", "Choose a reserve or the approved automatic window.")
        fingerprint = hashlib.sha256(
            f"counter-dispatch:{session_id}:{payload.model_dump_json(exclude_none=True)}".encode()
        ).hexdigest()
        recorded = db.get(ScheduleCallReceipt, (tenant_id, user_id, key))
        if recorded is not None:
            if recorded.request_hash != fingerprint:
                raise error(409, "IDEMPOTENCY_CONFLICT", "This key was used for a different queue command.")
            return BookingView.model_validate(recorded.response)

        tenant = tenant_lock(db, tenant_id)
        require_queue_service(db, tenant_id, lane.service_id)
        now = datetime.now(UTC)
        zone = ZoneInfo(tenant.timezone)
        if lane.status != "open" or lane.business_date != now.astimezone(zone).date():
            raise error(409, "QUEUE_NOT_DISPATCHABLE", "Open today's service queue before calling a token.")
        if db.scalar(select(exists().where(ScheduleBooking.tenant_id == tenant_id,
                ScheduleBooking.counter_id == counter.id, ScheduleBooking.status.in_(ACTIVE)))):
            raise error(409, "COUNTER_BUSY", "Finish or cancel the active counter token first.")
        token = db.scalar(select(LiveQueueToken).where(LiveQueueToken.tenant_id == tenant_id,
            LiveQueueToken.session_id == session_id, LiveQueueToken.status == "waiting")
            .order_by(LiveQueueToken.priority_pending.desc(), LiveQueueToken.queue_order,
                      LiveQueueToken.token_number).limit(1))
        if token is None or token.id != payload.expected_token_id or token.version != payload.expected_version:
            raise error(409, "QUEUE_CHANGED", "Refresh the waiting list before calling the next token.")
        if payload.slot_id is None:
            assert payload.auto_reserve_version is not None
            slot = acquire_auto_reserve(db, tenant, lane, user_id, payload.auto_reserve_version, now)
        else:
            slot = get_slot(db, payload.slot_id, tenant_id)
        if (slot.allocation != "walk_in" or slot.service_id != lane.service_id
                or slot.starts_at.astimezone(zone).date() != lane.business_date):
            raise error(409, "WALK_IN_RESERVE_REQUIRED", "Choose today's walk-in reserve for this service.")
        if (not assignment_active(db, tenant_id, slot.branch_id, slot.resource_id)
                or not slot_view(db, slot).available):
            raise error(409, "SLOT_UNAVAILABLE", "This walk-in reserve is no longer available.")

        # One authoritative booking per public token; preserve old placement in the audit record.
        existing = db.scalar(select(ScheduleBooking).where(ScheduleBooking.tenant_id == tenant_id,
            ScheduleBooking.live_queue_token_id == token.id))
        previous: dict[str, object] = {}
        if existing is None:
            booking_id = uuid4()
            b = ScheduleBooking(id=booking_id, tenant_id=tenant_id, slot_id=slot.id, actor_id=user_id,
                token_number=token.token_number, source="reception", status="checked_in", version=1,
                request_hash=fingerprint, idempotency_key=f"dispatch:{booking_id}", live_queue_token_id=token.id,
                counter_id=counter.id)
            db.add(b)
        else:
            if existing.status != "skipped" or token.queue_order == token.token_number:
                raise error(409, "TOKEN_CHANGED", "This token is not eligible to be called again.")
            b = existing
            previous = {"previous_slot_id": str(b.slot_id), "previous_counter_id": str(b.counter_id)}
            b.slot_id, b.counter_id = slot.id, counter.id
            b.status = "checked_in"
            b.version += 1
        token.status = "called"
        token.priority_pending = False
        token.version += 1
        db.flush()
        db.add(ScheduleEvent(tenant_id=tenant_id, actor_id=user_id, booking_id=b.id,
                             action="call_walk_in", version=b.version))
        audit(db, tenant_id, user_id, "waiting_token_called", token.id, previous |
              {"session_id": str(lane.id), "slot_id": str(slot.id), "counter_id": str(counter.id),
               "booking_id": str(b.id), "booking_version": b.version})
        result = booking_view(db, b)
        db.add(ScheduleCallReceipt(tenant_id=tenant_id, actor_id=user_id, key=key, request_hash=fingerprint,
                                   response=result.model_dump(mode="json")))
        db.commit()
        return result

    @app.post("/api/v1/schedule/bookings", status_code=201, responses=SERVICE_ERRORS)
    def self_book(payload: CustomerBooking, user_id: Principal, db: Database, key: Key) -> BookingView:
        booking = NewBooking.model_validate(payload.model_dump(exclude={"dependent_id"}, exclude_unset=True))
        return book(booking, user_id, db, key, None, dependent_id=payload.dependent_id)

    def group_finish(views: list[SlotView], deadline: datetime | None) -> GroupFinish:
        combined = Forecast(min(view.estimated_start for view in views),
                            max(view.estimated_finish for view in views),
                            max(view.upper_finish for view in views))
        return GroupFinish(estimated_finish=combined.finish, upper_finish=combined.upper_finish,
                           deadline=deadline, risk=deadline_risk(combined, deadline))

    def require_feasible_itinerary(db: Session, tenant_id: UUID,
                                   entries: list[tuple[ScheduleSlot, UUID | None, SlotView]]) -> None:
        # Callers hold the same tenant lock used by branch edits and travel settings. A preview
        # is not a hold: confirmation reads the route again rather than trusting the preview/client.
        branches_by_attendee: dict[UUID | None, set[UUID]] = defaultdict(set)
        for slot, attendee, _ in entries:
            if slot.branch_id is not None:
                branches_by_attendee[attendee].add(slot.branch_id)
        needed = {branch for branches in branches_by_attendee.values() if len(branches) > 1 for branch in branches}
        routes = active_travel_routes(db, tenant_id, needed)
        conflict = first_itinerary_conflict([
            AttendeeVisit(attendee, slot.branch_id, slot.starts_at, view.estimated_start,
                          view.estimated_finish, view.upper_finish)
            for slot, attendee, view in entries
        ], routes)
        if conflict == "GROUP_BRANCH_CHANGE":
            raise error(409, conflict, "Choose the same location or a configured travel direction for each attendee.")
        if conflict == "GROUP_ITINERARY_CONFLICT":
            raise error(409, conflict, "Allow more time between this attendee's services.")
        if conflict == "GROUP_TRAVEL_TIME_CONFLICT":
            raise error(409, conflict, "Allow more time for this attendee to travel between locations.")

    def validate_group_replacement(db: Session, original: ScheduleBooking, slot: ScheduleSlot,
                                   view: SlotView) -> None:
        siblings = db.execute(select(ScheduleBooking, ScheduleSlot).join(
            ScheduleSlot, ScheduleSlot.id == ScheduleBooking.slot_id,
        ).where(ScheduleBooking.tenant_id == original.tenant_id,
                ScheduleBooking.group_id == original.group_id, ScheduleBooking.customer_id == original.customer_id,
                ScheduleBooking.dependent_id == original.dependent_id, ScheduleBooking.status.in_(ACTIVE))).all()
        entries = [(slot, original.dependent_id, view)]
        for booking, sibling in siblings:
            projection = estimate(db, sibling, booking)
            if sibling.professional_id == slot.professional_id:
                candidate = ForecastItem("candidate", slot.starts_at, slot.duration_min, slot.buffer_min)
                projection = forecast([*provider_items(db, sibling), candidate], datetime.now(UTC))[str(booking.id)]
            entries.append((sibling, booking.dependent_id, slot_view(db, sibling, projection)))
        require_feasible_itinerary(db, original.tenant_id, entries)

    def validate_group(payload: GroupBookingRequest, user_id: UUID,
                       db: Session) -> tuple[UUID, list[ScheduleSlot], GroupBookingPreview]:
        tenant_id = db.scalar(select(ScheduleSlot.tenant_id).where(ScheduleSlot.id == payload.items[0].slot_id))
        if tenant_id is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Appointment slot unavailable.")
        tenant_lock(db, tenant_id)
        now = datetime.now(UTC)
        slots = [get_slot(db, item.slot_id, tenant_id) for item in payload.items]
        require_account_capacity(db, user_id, len(slots), now)
        intervals: list[AttendeeInterval] = []
        candidates: dict[UUID, list[ForecastItem]] = defaultdict(list)
        for item, slot in zip(payload.items, slots, strict=True):
            if not slot.published or slot.allocation != "appointment":
                raise error(404, "RESOURCE_NOT_FOUND", "Appointment slot unavailable.")
            if item.dependent_id is not None:
                profile = db.get(DependentProfile, item.dependent_id)
                if profile is None or profile.owner_id != user_id or profile.archived_at is not None:
                    raise error(404, "RESOURCE_NOT_FOUND", "Dependent profile unavailable.")
            if not assignment_active(db, tenant_id, slot.branch_id, slot.resource_id):
                raise error(409, "SLOT_UNAVAILABLE", "An appointment location or resource is unavailable.")
            occupied = occupied_slots(tenant_id, slot.professional_id, slot.resource_id,
                                      slot.starts_at, slot.ends_at).where(
                ScheduleSlot.id != slot.id, ScheduleSlot.published | exists().where(
                    ScheduleBooking.slot_id == ScheduleSlot.id, ScheduleBooking.status.in_(ACTIVE)))
            if db.scalar(select(occupied.exists())):
                raise error(409, "SLOT_UNAVAILABLE", "An appointment professional or resource is unavailable.")
            if has_existing_overlap(db, user_id, item.dependent_id, slot):
                raise error(409, "CUSTOMER_OVERLAP", "This attendee already has an overlapping reservation.")
            intervals.append(AttendeeInterval(item.dependent_id, slot.starts_at, slot.ends_at))
            candidates[slot.professional_id].append(ForecastItem(
                str(slot.id), slot.starts_at, slot.duration_min, slot.buffer_min))
        if has_attendee_overlap(intervals):
            raise error(409, "CUSTOMER_OVERLAP", "Choose nonoverlapping times for each attendee.")
        projections: dict[UUID, dict[str, Forecast]] = {}
        views: list[SlotView] = []
        for slot in slots:
            professional_id = slot.professional_id
            if professional_id not in projections:
                projections[professional_id] = forecast(
                    provider_items(db, slot) + candidates[professional_id], now)
            view = slot_view(db, slot, projections[professional_id][str(slot.id)], now=now)
            if not view.available:
                raise error(409, "SLOT_UNAVAILABLE", "An appointment slot is no longer available.")
            views.append(view)
        require_feasible_itinerary(
            db, tenant_id, [(slot, item.dependent_id, view)
                            for slot, item, view in zip(slots, payload.items, views, strict=True)],
        )
        if payload.deadline is not None and payload.deadline <= max(slot.starts_at for slot in slots):
            raise error(422, "INVALID_DEADLINE", "Finish-by time must be after every booked start.")
        return tenant_id, slots, GroupBookingPreview(
            slots=views, **group_finish(views, payload.deadline).model_dump())

    groups_path = "/api/v1/schedule/booking-groups"

    @app.post(f"{groups_path}/preview", responses=SERVICE_ERRORS)
    def preview_booking_group(payload: GroupBookingRequest, user_id: Principal, db: Database) -> GroupBookingPreview:
        advisory_lock(db, [customer_booking_lock(user_id)])
        _, _, preview = validate_group(payload, user_id, db)
        return preview

    @app.post(groups_path, status_code=201, responses=SERVICE_ERRORS)
    def create_booking_group(payload: GroupBookingRequest, user_id: Principal, db: Database,
                             key: Key) -> GroupBookingReceipt:
        advisory_lock(db, [customer_booking_lock(user_id)])
        fingerprint = payload.fingerprint()
        previous = db.scalar(select(ScheduleBookingGroup).where(
            ScheduleBookingGroup.customer_id == user_id, ScheduleBookingGroup.idempotency_key == key))
        if previous is not None:
            if previous.request_hash != fingerprint:
                raise error(409, "IDEMPOTENCY_CONFLICT", "Idempotency key was used for another request.")
            receipt = GroupBookingReceipt.model_validate(previous.receipt)
            for booking_item, item in zip(receipt.items, payload.items, strict=True):
                booking_item.dependent = attendee_view(db, user_id, item.dependent_id)
            return receipt

        tenant_id, slots, preview = validate_group(payload, user_id, db)
        if preview.risk in {"tight", "at_risk"} and not payload.accept_risk:
            raise error(409, "DEADLINE_RISK", "Estimated completion may exceed the group's deadline.")
        group = ScheduleBookingGroup(id=uuid4(), tenant_id=tenant_id, customer_id=user_id,
                                     idempotency_key=key, request_hash=fingerprint, receipt={},
                                     current_deadline=payload.deadline)
        db.add(group)
        db.flush()
        first = allocate_tokens(db, tenant_id, len(slots))
        bookings = []
        for position, (slot, item) in enumerate(zip(slots, payload.items, strict=True)):
            booking = ScheduleBooking(
                id=uuid4(), tenant_id=tenant_id, slot_id=slot.id, actor_id=user_id, customer_id=user_id,
                token_number=first + position, source="self", dependent_id=item.dependent_id,
                group_id=group.id, group_position=position, deadline=payload.deadline, status="confirmed",
                version=1, idempotency_key=f"group:{group.id}:{position}", request_hash=fingerprint)
            db.add(booking)
            bookings.append(booking)
        db.flush()
        items = []
        for booking, view in zip(bookings, preview.slots, strict=True):
            db.add(ScheduleEvent(tenant_id=tenant_id, actor_id=user_id, booking_id=booking.id,
                                 action="book", version=1))
            items.append(booking_view(db, booking, customer_id=user_id,
                                      projection=Forecast(view.estimated_start, view.estimated_finish,
                                                          view.upper_finish)))
        receipt = GroupBookingReceipt(id=group.id, items=items, **preview.model_dump(exclude={"slots"}))
        group.receipt = receipt.model_copy(update={
            "items": [item.model_copy(update={"dependent": None}) for item in items],
        }).model_dump(mode="json")
        db.commit()
        return receipt

    def current_group_receipt(db: Session, group: ScheduleBookingGroup) -> GroupBookingReceipt:
        rows = db.scalars(select(ScheduleBooking).where(
            ScheduleBooking.group_id == group.id, ScheduleBooking.tenant_id == group.tenant_id,
            ScheduleBooking.customer_id == group.customer_id,
        ).order_by(ScheduleBooking.group_position)).all()
        snapshot = GroupBookingReceipt.model_validate(group.receipt)
        items = [booking_view(db, booking, customer_id=group.customer_id) for booking in rows]
        current_slots = [item.slot for item in items if item.status not in RELEASED]
        current_slots = current_slots or [item.slot for item in items]
        finish = (group_finish(current_slots, group.current_deadline).model_dump() if current_slots
                  else snapshot.model_copy(update={"deadline": group.current_deadline}).model_dump(exclude={"id", "items"}))
        return GroupBookingReceipt(id=group.id, items=items, **finish)

    @app.get(groups_path, responses=SERVICE_ERRORS)
    def my_booking_groups(user_id: Principal, db: Database,
                          limit: Annotated[int, Query(ge=1, le=25)] = 10) -> list[GroupBookingReceipt]:
        groups = db.scalars(select(ScheduleBookingGroup).where(
            ScheduleBookingGroup.customer_id == user_id,
        ).order_by(ScheduleBookingGroup.created_at.desc(), ScheduleBookingGroup.id.desc()).limit(limit)).all()
        return [current_group_receipt(db, group) for group in groups]

    @app.get(f"{groups_path}/{{group_id}}", responses=SERVICE_ERRORS)
    def my_booking_group(group_id: UUID, user_id: Principal, db: Database) -> GroupBookingReceipt:
        group = db.scalar(select(ScheduleBookingGroup).where(
            ScheduleBookingGroup.id == group_id, ScheduleBookingGroup.customer_id == user_id))
        if group is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Booking group unavailable.")
        return current_group_receipt(db, group)

    def lock_group_for_reschedule(db: Session, group_id: UUID, user_id: UUID) -> ScheduleBookingGroup:
        advisory_lock(db, [customer_booking_lock(user_id)])
        group = db.scalar(select(ScheduleBookingGroup).where(
            ScheduleBookingGroup.id == group_id, ScheduleBookingGroup.customer_id == user_id))
        if group is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Booking group unavailable.")
        tenant_lock(db, group.tenant_id)
        return group

    def validate_group_reschedule(db: Session, group: ScheduleBookingGroup, payload: RescheduleGroup,
                                  user_id: UUID) -> tuple[list[ScheduleBooking], list[int], list[ScheduleSlot],
                                                           GroupReschedulePreview]:
        tenant_id = group.tenant_id
        originals = db.scalars(select(ScheduleBooking).where(
            ScheduleBooking.group_id == group.id, ScheduleBooking.tenant_id == tenant_id,
            ScheduleBooking.customer_id == user_id,
        ).order_by(ScheduleBooking.group_position).with_for_update()).all()
        supplied = {item.booking_id: item for item in payload.items}
        if len(supplied) != len(payload.items) or len({item.slot_id for item in payload.items}) != len(payload.items):
            raise error(422, "INVALID_REPLACEMENT", "Provide one distinct replacement per group appointment.")
        if set(supplied) != {booking.id for booking in originals}:
            raise error(409, "STALE_GROUP_MEMBERSHIP", "Refresh the full group before retrying.")

        deadline_edited = "deadline" in payload.model_fields_set
        group_deadline = payload.deadline if deadline_edited else group.current_deadline
        now = datetime.now(UTC)
        replacements: list[GroupItem] = []
        positions: list[int] = []
        for original in originals:
            move = supplied[original.id]
            if original.version != move.expected_version:
                raise error(409, "STALE_VERSION", "Refresh the group before retrying.")
            original_slot = get_slot(db, original.slot_id, tenant_id)
            if (original.status != "confirmed" or original.source != "self" or original.live_queue_token_id
                    or original.actual_start is not None or original.counter_id is not None
                    or original_slot.allocation != "appointment" or original_slot.starts_at <= now):
                raise error(409, "RESCHEDULE_NOT_ALLOWED", "Every group appointment must be upcoming and confirmed.")
            slot = get_slot(db, move.slot_id, tenant_id)
            if slot.id == original_slot.id or slot.service_id != original_slot.service_id:
                raise error(422, "INVALID_REPLACEMENT", "Select a different slot for each appointment's same service.")
            assert original.group_position is not None
            positions.append(original.group_position)
            replacements.append(GroupItem(slot_id=slot.id, dependent_id=original.dependent_id))
        # Simulate release inside the locked transaction to reuse the checkout's exact capacity,
        # overlap and forecast checks. Preview calls this only inside an always-rolled-back savepoint.
        for original in originals:
            original.status = "cancelled"
        db.flush()
        _, slots, booking_preview = validate_group(GroupBookingRequest(
            items=replacements, deadline=group_deadline,
        ), user_id, db)
        members = []
        for original, slot, view in zip(originals, slots, booking_preview.slots, strict=True):
            member_deadline = group_deadline if deadline_edited else original.deadline
            if member_deadline is not None and member_deadline <= slot.starts_at:
                raise error(422, "INVALID_DEADLINE", "Finish-by time must be after the replacement start.")
            member_risk = deadline_risk(
                Forecast(view.estimated_start, view.estimated_finish, view.upper_finish), member_deadline,
            )
            members.append(GroupRescheduleMemberPreview(
                booking_id=original.id, slot_id=slot.id, deadline=member_deadline, risk=member_risk))
        requiring_consent = {"tight", "at_risk"}
        preview = GroupReschedulePreview(
            **booking_preview.model_dump(), members=members,
            requires_risk_acceptance=booking_preview.risk in requiring_consent
            or any(member.risk in requiring_consent for member in members),
        )
        return list(originals), positions, slots, preview

    @app.post(f"{groups_path}/{{group_id}}/reschedule/preview", responses=SERVICE_ERRORS)
    def preview_group_reschedule(group_id: UUID, payload: RescheduleGroup, user_id: Principal,
                                 db: Database, response: Response) -> GroupReschedulePreview:
        response.headers["Cache-Control"] = "no-store"
        group = lock_group_for_reschedule(db, group_id, user_id)
        # The savepoint is explicitly rolled back, even on success, before returning any quote.
        with db.begin_nested() as savepoint:
            _, _, _, preview = validate_group_reschedule(db, group, payload, user_id)
            savepoint.rollback()
        return preview

    @app.post(f"{groups_path}/{{group_id}}/reschedule", status_code=201, responses=SERVICE_ERRORS)
    def reschedule_group(group_id: UUID, payload: RescheduleGroup, user_id: Principal,
                         db: Database, key: Key, response: Response) -> GroupBookingReceipt:
        response.headers["Cache-Control"] = "no-store"
        group = lock_group_for_reschedule(db, group_id, user_id)
        tenant_id = group.tenant_id
        # This internal prefix contains U+0100, which cannot occur in a Starlette request header
        # (ASGI header bytes are decoded as Latin-1). It cannot shadow other schedule receipt keys.
        receipt_key = "group-reschedule:\u0100:" + hashlib.sha256(key.encode()).hexdigest()
        ordered = sorted(payload.items, key=lambda member: member.booking_id)
        unless_edited = set() if "deadline" in payload.model_fields_set else {"deadline"}
        canonical = payload.model_copy(update={"items": ordered}).model_dump_json(exclude=unless_edited)
        fingerprint = hashlib.sha256(f"group-reschedule:v1:{group_id}:{canonical}".encode()).hexdigest()
        recorded = db.get(ScheduleCallReceipt, (tenant_id, user_id, receipt_key))
        if recorded is not None:
            if recorded.request_hash != fingerprint:
                raise error(409, "IDEMPOTENCY_CONFLICT", "Idempotency key was used for another group reschedule.")
            receipt = GroupBookingReceipt.model_validate(recorded.response)
            dependent_ids = dict(db.execute(select(ScheduleBooking.id, ScheduleBooking.dependent_id).where(
                ScheduleBooking.id.in_([item.id for item in receipt.items]),
                ScheduleBooking.tenant_id == tenant_id, ScheduleBooking.customer_id == user_id,
            )).tuples().all())
            for item in receipt.items:
                item.dependent = attendee_view(db, user_id, dependent_ids.get(item.id))
            return receipt

        originals, positions, slots, preview = validate_group_reschedule(db, group, payload, user_id)
        if preview.requires_risk_acceptance and not payload.accept_risk:
            raise error(409, "DEADLINE_RISK", "Estimated completion may exceed a finish-by deadline.")

        for original in originals:
            original.version += 1
            original.group_id = original.group_position = None
            original.check_in_digest = original.check_in_expires_at = original.check_in_version = None
        db.flush()

        first = allocate_tokens(db, tenant_id, len(slots))
        bookings = []
        for index, (slot, original, position, member) in enumerate(
            zip(slots, originals, positions, preview.members, strict=True)
        ):
            booking = ScheduleBooking(
                id=uuid4(), tenant_id=tenant_id, slot_id=slot.id, actor_id=user_id, customer_id=user_id,
                token_number=first + index, source="self", dependent_id=original.dependent_id,
                group_id=group.id, group_position=position, deadline=member.deadline, status="confirmed",
                version=1, idempotency_key=f"group-move:{uuid4()}", request_hash=fingerprint,
            )
            bookings.append(booking)
            db.add(booking)
            db.add(ScheduleEvent(tenant_id=tenant_id, actor_id=user_id, booking_id=original.id,
                                 action="rescheduled_from", version=original.version))
        db.flush()
        items = []
        for booking, view in zip(bookings, preview.slots, strict=True):
            db.add(ScheduleEvent(tenant_id=tenant_id, actor_id=user_id, booking_id=booking.id,
                                 action="rescheduled_to", version=1))
            items.append(booking_view(db, booking, customer_id=user_id,
                                      projection=Forecast(view.estimated_start, view.estimated_finish,
                                                          view.upper_finish)))
        result = GroupBookingReceipt(id=group.id, items=items, **preview.model_dump(
            exclude={"slots", "members", "requires_risk_acceptance"}))
        group.current_deadline = preview.deadline
        audit(db, tenant_id, user_id, "group_rescheduled", group.id,
              {"member_count": len(items), "deadline_edited": "deadline" in payload.model_fields_set})
        # Persist the successful outcome, without names or QR/check-in data, before commit.
        db.add(ScheduleCallReceipt(tenant_id=tenant_id, actor_id=user_id, key=receipt_key,
                                   request_hash=fingerprint, response=result.model_copy(update={
                                       "items": [item.model_copy(update={"dependent": None}) for item in items],
                                   }).model_dump(mode="json")))
        db.commit()
        return result

    @app.post("/api/v1/schedule/bookings/{booking_id}/reschedule", status_code=201, responses=SERVICE_ERRORS)
    def reschedule_booking(booking_id: UUID, payload: RescheduleBooking, user_id: Principal,
                           db: Database, key: Key) -> BookingView:
        return book(payload, user_id, db, key, None, original_id=booking_id, original_version=payload.expected_version)

    @app.post("/api/v1/appointment-waitlist/offers/{offer_id}/accept", status_code=201, responses=SERVICE_ERRORS)
    def accept_appointment_offer(offer_id: UUID, payload: AcceptAppointmentOffer, user_id: Principal,
                                 db: Database, key: Key) -> BookingView:
        offer = offer_booking_snapshot(db, offer_id, user_id)
        if offer is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        return book(NewBooking(slot_id=offer.slot_id), user_id, db, key, None,
                    offer_id=offer_id, offer_version=payload.expected_version)

    def customer_proposal(db: Session, proposal_id: UUID, user_id: UUID,
                          *, for_update: bool = False) -> RescheduleProposal:
        query = select(RescheduleProposal).where(
            RescheduleProposal.id == proposal_id, RescheduleProposal.customer_id == user_id)
        row = db.scalar(query.with_for_update().execution_options(populate_existing=True) if for_update else query)
        if row is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        return row

    def require_pending_proposal(proposal: RescheduleProposal) -> None:
        if proposal.status != "pending":
            raise error(409, "PROPOSAL_NOT_ACTIVE", "This proposal is no longer pending.")
        if proposal.expires_at <= datetime.now(UTC):
            raise error(409, "PROPOSAL_EXPIRED", "This proposal has expired.")

    def can_propose(original: ScheduleBooking, slot: ScheduleSlot, now: datetime) -> bool:
        return (original.status == "confirmed" and original.source == "self"
                and original.customer_id is not None and original.live_queue_token_id is None
                and slot.allocation == "appointment" and slot.starts_at > now)

    def proposal_view(db: Session, proposal: RescheduleProposal, original: ScheduleBooking,
                      views: dict[UUID, SlotView] | None = None) -> RescheduleProposalView:
        if views is None:
            current = slot_view(db, get_slot(db, proposal.original_slot_id, proposal.tenant_id))
            replacement = slot_view(db, get_slot(db, proposal.slot_id, proposal.tenant_id))
        else:
            current, replacement = views[proposal.original_slot_id], views[proposal.slot_id]
        status = effective_proposal_status(proposal.status, proposal.expires_at, original.version,
                                           proposal.booking_version, original.status, current.starts_at,
                                           datetime.now(UTC))
        return RescheduleProposalView(
            id=proposal.id, booking_id=proposal.booking_id, current=current,
            replacement=replacement, expires_at=proposal.expires_at,
            deadline=original.deadline, status=status,
        )

    @app.post("/api/v1/schedule/reception-bookings/{booking_id}/proposals", status_code=201, responses=SERVICE_ERRORS)
    def issue_reschedule_proposal(booking_id: UUID, payload: IssueRescheduleProposal, user_id: Principal,
                                  db: Database, tenant_id: TenantSelector) -> RescheduleProposalView:
        staff(db, tenant_id, user_id, operators)
        original = db.scalar(select(ScheduleBooking).where(
            ScheduleBooking.id == booking_id, ScheduleBooking.tenant_id == tenant_id).with_for_update())
        if original is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if original.version != payload.expected_version:
            raise error(409, "STALE_VERSION", "Refresh booking before retrying.")
        current = get_slot(db, original.slot_id, tenant_id)
        now = datetime.now(UTC)
        if not can_propose(original, current, now) or original.customer_id is None:
            raise error(409, "RESCHEDULE_NOT_ALLOWED", "Only an upcoming customer appointment can receive a proposal.")
        replacement = get_slot(db, payload.slot_id, tenant_id)
        if (replacement.id == current.id or replacement.service_id != current.service_id
                or replacement.allocation != "appointment" or not replacement.published):
            raise error(422, "INVALID_REPLACEMENT", "Choose a different published appointment for the same service.")
        existing = db.scalar(select(RescheduleProposal).where(
            RescheduleProposal.tenant_id == tenant_id, RescheduleProposal.booking_id == original.id,
            RescheduleProposal.booking_version == original.version,
            RescheduleProposal.status == "pending", RescheduleProposal.expires_at > now).limit(1))
        if existing is not None:
            if existing.slot_id != replacement.id:
                raise error(409, "PROPOSAL_ALREADY_PENDING", "An appointment change is already pending.")
            return proposal_view(db, existing, original)
        if payload.incident_id is not None:
            review = find_recovery_options(db, tenant_id, user_id, original.id, None,
                                           now=now, incident_id=payload.incident_id)
            if not any(option.slot_id == replacement.id for option in review.options):
                raise error(409, "DISRUPTION_CHANGED", "The suggested replacement changed. Check alternatives again.")
        if (not assignment_active(db, tenant_id, replacement.branch_id, replacement.resource_id)
                or not slot_view(db, replacement).available):
            raise error(409, "SLOT_UNAVAILABLE", "This slot is no longer available.")
        if original.deadline is not None and original.deadline <= replacement.starts_at:
            raise error(422, "INVALID_DEADLINE", "Choose a replacement that starts before the original deadline.")
        expires_at = min(now + timedelta(hours=24), current.starts_at, replacement.starts_at)
        if expires_at <= datetime.now(UTC):
            raise error(409, "SLOT_UNAVAILABLE", "This slot is no longer available.")
        row = RescheduleProposal(id=uuid4(), tenant_id=tenant_id, booking_id=original.id,
                                 original_slot_id=current.id, customer_id=original.customer_id,
                                 slot_id=replacement.id, booking_version=original.version,
                                 status="pending", expires_at=expires_at)
        db.add(row)
        stage_push(db, "proposal", row.id, original.customer_id, row.expires_at)
        audit(db, tenant_id, user_id, "reschedule_proposal_issued", row.id, {
            "booking_id": str(original.id),
            **({"incident_id": str(payload.incident_id)} if payload.incident_id is not None else {}),
        })
        result = proposal_view(db, row, original)
        db.commit()
        return result

    @app.get("/api/v1/schedule/reschedule-proposals", responses=SERVICE_ERRORS)
    def my_reschedule_proposals(user_id: Principal, db: Database) -> list[RescheduleProposalView]:
        actionable = ((RescheduleProposal.status == "pending")
                      & (RescheduleProposal.expires_at > datetime.now(UTC))
                      & (RescheduleProposal.booking_version == ScheduleBooking.version)
                      & (ScheduleBooking.status == "confirmed"))
        rows = db.execute(select(RescheduleProposal, ScheduleBooking).join(
            ScheduleBooking, ScheduleBooking.id == RescheduleProposal.booking_id).where(
            RescheduleProposal.customer_id == user_id).order_by(
            actionable.desc(), RescheduleProposal.created_at.desc(), RescheduleProposal.id).limit(20)).all()
        if not rows:
            return []
        ids = {slot_id for proposal, _ in rows for slot_id in (proposal.slot_id, proposal.original_slot_id)}
        slots = list(db.scalars(select(ScheduleSlot).where(ScheduleSlot.id.in_(ids))))
        views = {view.id: view for view in slot_views(db, slots)}
        return [proposal_view(db, proposal, original, views) for proposal, original in rows]

    @app.post("/api/v1/schedule/reschedule-proposals/{proposal_id}/accept", status_code=201, responses=SERVICE_ERRORS)
    def accept_reschedule_proposal(proposal_id: UUID, payload: AcceptRescheduleProposal, user_id: Principal,
                                   db: Database, key: Key) -> BookingView:
        proposal = customer_proposal(db, proposal_id, user_id)
        return book(NewBooking(slot_id=proposal.slot_id, accept_risk=payload.accept_risk), user_id, db, key, None,
                    original_id=proposal.booking_id, original_version=proposal.booking_version, proposal_id=proposal.id)

    @app.post("/api/v1/schedule/reschedule-proposals/{proposal_id}/decline", responses=SERVICE_ERRORS)
    def decline_reschedule_proposal(proposal_id: UUID, payload: DeclineRescheduleProposal, user_id: Principal,
                                    db: Database) -> RescheduleProposalView:
        proposal = customer_proposal(db, proposal_id, user_id)
        tenant_lock(db, proposal.tenant_id)
        proposal = customer_proposal(db, proposal_id, user_id, for_update=True)
        original = db.get(ScheduleBooking, proposal.booking_id)
        assert original is not None
        if proposal.status == "declined":
            return proposal_view(db, proposal, original)
        require_pending_proposal(proposal)
        proposal.status = "declined"
        audit(db, proposal.tenant_id, user_id, "reschedule_proposal_declined", proposal.id,
              {"booking_id": str(proposal.booking_id)})
        result = proposal_view(db, proposal, original)
        db.commit()
        return result

    @app.post("/api/v1/schedule/reception-bookings", status_code=201, responses=SERVICE_ERRORS)
    def reception_book(payload: NewBooking, user_id: Principal, db: Database,
                       tenant_id: TenantSelector, key: Key) -> BookingView:
        return book(payload, user_id, db, key, tenant_id)

    @app.post("/api/v1/schedule/reception-walk-ins", status_code=201, responses=SERVICE_ERRORS)
    def reception_walk_in(payload: NewWalkIn, user_id: Principal, db: Database,
                          tenant_id: TenantSelector, key: Key) -> BookingView:
        return book(NewBooking(slot_id=payload.slot_id), user_id, db, key, tenant_id, arrived_walk_in=True)

    @app.get("/api/v1/schedule/bookings", responses=SERVICE_ERRORS)
    def my_bookings(user_id: Principal, db: Database) -> list[BookingView]:
        return [booking_view(db, b, customer_id=user_id) for b in db.scalars(select(ScheduleBooking).where(
            ScheduleBooking.customer_id == user_id).order_by(ScheduleBooking.created_at.desc()).limit(100))]

    @app.get("/api/v1/schedule/reception-bookings", responses=SERVICE_ERRORS)
    def reception_bookings(user_id: Principal, db: Database, tenant_id: TenantSelector, response: Response,
                           token_number: Annotated[int | None, Query(ge=1, le=9_007_199_254_740_991)] = None,
                           ) -> list[BookingView]:
        staff(db, tenant_id, user_id, operators)
        response.headers["Cache-Control"] = "no-store"
        query = select(ScheduleBooking).where(ScheduleBooking.tenant_id == tenant_id)
        if token_number is not None:
            booking = db.scalar(query.where(ScheduleBooking.token_number == token_number))
            return [booking_view(db, booking)] if booking is not None else []
        return [booking_view(db, b) for b in db.scalars(
            query.order_by(ScheduleBooking.created_at.desc()).limit(100))]

    def update_booking(booking_id: UUID, payload: BookingAction, user_id: UUID, db: Session,
                       tenant_id: UUID | None, receipt: ScheduleCallReceipt | None = None, *,
                       appointment_qr: bool = False) -> BookingView:
        q = select(ScheduleBooking).where(ScheduleBooking.id == booking_id)
        q = q.where(ScheduleBooking.customer_id == user_id) if tenant_id is None else q.where(
            ScheduleBooking.tenant_id == tenant_id)
        initial = db.scalar(q)
        if initial is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        selected_tenant = initial.tenant_id
        db.expire(initial)
        if tenant_id is None:
            tenant_lock(db, selected_tenant)
            if payload.action != "cancel":
                raise error(403, "PERMISSION_DENIED", "Only staff may update service progress.")
        role = None if tenant_id is None else service_role(db, selected_tenant, user_id)
        b = db.scalar(q.with_for_update())
        assert b is not None
        if tenant_id is not None:
            if b.counter_id is None and role not in operators:
                raise error(403, "PERMISSION_DENIED", "Permission denied.")
            if b.counter_id is not None and role not in {"owner", "manager"} and (
                role not in operators | {"counter_staff"}
                or db.get(CounterAssignment, (selected_tenant, b.counter_id, user_id)) is None
            ):
                raise error(403, "COUNTER_ASSIGNMENT_REQUIRED", "An active assignment to this counter is required.")
        if b.version != payload.expected_version:
            raise error(409, "STALE_VERSION", "Refresh booking before retrying.")
        slot = get_slot(db, b.slot_id, selected_tenant)
        now = datetime.now(UTC)
        action = payload.action
        if (action == "transfer_call") != (payload.target_counter_id is not None):
            raise error(422, "COUNTER_TARGET_REQUIRED", "Supply a destination only when transferring a call.")
        if b.call_held and action in {"start", "recall"}:
            raise error(409, "CALL_ON_HOLD", "Resume the walk-in call before calling again or starting service.")

        def protect_counter_appointments(projected_end: datetime) -> None:
            if b.counter_id is None:
                return
            protected_assignment = ScheduleSlot.professional_id == slot.professional_id
            if slot.resource_id is not None:
                protected_assignment = protected_assignment | (
                    (ScheduleSlot.resource_id == slot.resource_id) & (ScheduleSlot.branch_id == slot.branch_id)
                )
            next_slot = select(ScheduleSlot.id).where(
                ScheduleSlot.tenant_id == selected_tenant, protected_assignment,
                ScheduleSlot.allocation == "appointment", ScheduleSlot.starts_at > slot.starts_at,
                ScheduleSlot.starts_at < projected_end,
                ScheduleSlot.published | exists().where(
                    ScheduleBooking.slot_id == ScheduleSlot.id, ScheduleBooking.status.in_(ACTIVE)))
            if db.scalar(select(next_slot.exists())):
                raise error(409, "PROTECTED_APPOINTMENT", "Walk-in would overlap protected appointment time.")

        if action == "check_in" and b.status == "confirmed":
            b.status = "checked_in"
            if appointment_qr:
                audit(db, selected_tenant, user_id, "appointment_qr_checked_in", b.id,
                      {"version": b.version + 1})
        elif action == "start" and (b.status == "checked_in" or (appointment_qr and b.status == "confirmed")):
            if now < slot.starts_at:
                if appointment_qr:
                    raise error(409, "APPOINTMENT_TOO_EARLY",
                                "The appointment time has not arrived. You can check the customer in instead.")
                raise error(409, "INVALID_TRANSITION", "This action is not currently allowed.")
            earlier = db.scalar(select(exists().where(ScheduleBooking.slot_id == ScheduleSlot.id,
                ScheduleSlot.tenant_id == selected_tenant, ScheduleSlot.professional_id == slot.professional_id,
                ScheduleBooking.id != b.id, ScheduleBooking.status.in_(ACTIVE),
                (ScheduleBooking.status == "serving") | (ScheduleSlot.starts_at < slot.starts_at))))
            if earlier:
                raise error(409, "PROFESSIONAL_BUSY", "Resolve the earlier appointment before starting this service.")
            if slot.allocation == "walk_in":
                projected_end = now + timedelta(minutes=slot.duration_min + slot.buffer_min)
                conflict = db.scalar(select(exists().where(ScheduleBooking.slot_id == ScheduleSlot.id,
                    ScheduleSlot.tenant_id == selected_tenant, ScheduleSlot.professional_id == slot.professional_id,
                    ScheduleSlot.starts_at > slot.starts_at, ScheduleSlot.starts_at < projected_end,
                    ScheduleSlot.allocation == "appointment", ScheduleBooking.status.in_(ACTIVE))))
                if conflict:
                    raise error(409, "PROTECTED_APPOINTMENT", "Walk-in would overlap a confirmed appointment.")
            protect_counter_appointments(now + timedelta(minutes=slot.duration_min + slot.buffer_min))
            b.status, b.actual_start = "serving", now
            b.expected_end = now + timedelta(minutes=slot.duration_min)
            if appointment_qr:
                audit(db, selected_tenant, user_id, "appointment_qr_started", b.id,
                      {"version": b.version + 1})
        elif action in {"recall", "hold_call", "resume_call", "transfer_call"} and (
            b.status == "checked_in" and b.live_queue_token_id is not None and b.counter_id is not None
        ):
            source_counter = b.counter_id
            assigned_counter(db, selected_tenant, user_id, source_counter)
            lane = db.scalar(select(LiveQueueSession).join(LiveQueueToken, (
                (LiveQueueToken.tenant_id == LiveQueueSession.tenant_id)
                & (LiveQueueToken.session_id == LiveQueueSession.id)
            )).where(LiveQueueToken.tenant_id == selected_tenant, LiveQueueToken.id == b.live_queue_token_id,
                     LiveQueueToken.status == "called", LiveQueueSession.status.in_(("open", "paused"))))
            tenant = db.get(Tenant, selected_tenant)
            if lane is None or tenant is None or lane.business_date != now.astimezone(ZoneInfo(tenant.timezone)).date():
                raise error(409, "INVALID_TRANSITION", "Only today's active walk-in call can be changed.")
            if action == "recall":
                if b.call_repeated:
                    raise error(409, "CALL_ALREADY_REPEATED", "This ticket was already called again.")
                b.call_repeated = True
            elif action == "hold_call" and not b.call_held:
                b.call_held = True
            elif action == "resume_call" and b.call_held:
                b.call_held = False
            elif action == "transfer_call" and b.call_held and slot.allocation == "walk_in":
                target_id = payload.target_counter_id
                assert target_id is not None
                target = db.scalar(select(ServiceCounter).where(
                    ServiceCounter.id == target_id, ServiceCounter.tenant_id == selected_tenant,
                    ServiceCounter.service_id == lane.service_id,
                ))
                if (target is None or target.id == source_counter or lane.status != "open"
                        or slot.service_id != lane.service_id):
                    raise error(409, "TRANSFER_UNAVAILABLE", "Choose a different available counter for this service.")
                assigned_counter(db, selected_tenant, user_id, target.id)
                if db.scalar(select(exists().where(
                    ScheduleBooking.tenant_id == selected_tenant, ScheduleBooking.counter_id == target.id,
                    ScheduleBooking.status.in_(ACTIVE),
                ))):
                    raise error(409, "COUNTER_BUSY", "The destination counter is already occupied.")
                # The tenant lock and unique busy-counter index also serialize dispatch;
                # the same reservation, professional, token and queue order stay intact.
                b.counter_id = target.id
                audit(db, selected_tenant, user_id, "waiting_token_transferred", b.live_queue_token_id,
                      {"from_counter_id": str(source_counter), "to_counter_id": str(target.id),
                       "booking_id": str(b.id), "version": b.version + 1})
            else:
                raise error(409, "INVALID_TRANSITION", "This action is not currently allowed.")
        elif action == "extend" and b.status == "serving" and payload.remaining_min is not None:
            protect_counter_appointments(now + timedelta(minutes=payload.remaining_min + slot.buffer_min))
            b.expected_end = now + timedelta(minutes=payload.remaining_min)
        elif action == "complete" and b.status == "serving":
            b.status, b.actual_finish = "completed", now
        elif action == "skip" and b.status == "checked_in" and b.live_queue_token_id is not None:
            if payload.skip_reason is None:
                raise error(422, "SKIP_REASON_REQUIRED", "Choose a reason for skipping this token.")
            token = db.scalar(select(LiveQueueToken).where(LiveQueueToken.tenant_id == selected_tenant,
                LiveQueueToken.id == b.live_queue_token_id).with_for_update())
            if token is None or token.status != "called":
                raise error(409, "TOKEN_CHANGED", "This token has changed. Refresh before retrying.")
            b.status = token.status = "skipped"
            token.skipped_at = now
            token.version += 1
            audit(db, selected_tenant, user_id, "waiting_token_skipped", token.id,
                  {"counter_id": str(b.counter_id), "slot_id": str(slot.id), "reason": payload.skip_reason,
                   "booking_id": str(b.id), "version": token.version})
        elif action == "cancel" and b.status in ("confirmed", "checked_in"):
            b.status = "cancelled"
        elif action == "no_show" and b.status == "confirmed":
            policy = (appointment_queue_policy(db, selected_tenant) if slot.allocation == "appointment"
                      else QueuePolicyView())
            if now < slot.starts_at + timedelta(minutes=policy.arrival_grace_minutes):
                raise error(409, "INVALID_TRANSITION", "This action is not currently allowed.")
            # If earlier work remains, do not penalize a customer for business delay.
            earlier = db.scalar(select(exists().where(ScheduleBooking.slot_id == ScheduleSlot.id,
                ScheduleSlot.tenant_id == selected_tenant, ScheduleSlot.professional_id == slot.professional_id,
                ScheduleSlot.starts_at < slot.starts_at, ScheduleBooking.status.in_(ACTIVE))))
            latest_finish = db.scalar(select(func.max(ScheduleBooking.actual_finish)).join(
                ScheduleSlot, ScheduleSlot.id == ScheduleBooking.slot_id).where(
                ScheduleSlot.tenant_id == selected_tenant, ScheduleSlot.professional_id == slot.professional_id,
                ScheduleSlot.starts_at < slot.starts_at))
            if earlier or (latest_finish is not None
                           and now < latest_finish + timedelta(minutes=policy.business_recovery_grace_minutes)):
                raise error(409, "BUSINESS_DELAY", "Earlier service is unresolved or grace period is still active.")
            b.status = "no_show"
        else:
            raise error(409, "INVALID_TRANSITION", "This action is not currently allowed.")
        if b.status != "checked_in":
            b.call_held = False
        if action != "recall":
            b.check_in_digest = b.check_in_expires_at = b.check_in_version = None
        b.version += 1
        db.add(ScheduleEvent(tenant_id=selected_tenant, actor_id=user_id, booking_id=b.id,
                             action=action, version=b.version))
        db.flush()
        result = booking_view(db, b, customer_id=user_id if tenant_id is None else None)
        if receipt is not None:
            receipt.response = result.model_dump(mode="json")
            db.add(receipt)
        db.commit()
        return result

    @app.patch("/api/v1/schedule/bookings/{booking_id}", responses=SERVICE_ERRORS)
    def customer_action(booking_id: UUID, payload: BookingAction, user_id: Principal, db: Database) -> BookingView:
        return update_booking(booking_id, payload, user_id, db, None)

    @app.patch("/api/v1/schedule/reception-bookings/{booking_id}", responses=SERVICE_ERRORS)
    def staff_action(booking_id: UUID, payload: BookingAction, user_id: Principal, db: Database,
                     tenant_id: TenantSelector) -> BookingView:
        return update_booking(booking_id, payload, user_id, db, tenant_id)

    def check_in_unavailable() -> ApiError:
        return error(409, "CHECK_IN_UNAVAILABLE", "Appointment code unavailable. Ask for a new code or use manual check-in.")

    def check_in_ready(booking: ScheduleBooking, slot: ScheduleSlot) -> bool:
        return (booking.customer_id is not None and booking.status == "confirmed" and booking.counter_id is None
                and slot.allocation == "appointment")

    def check_in_eligible(booking: ScheduleBooking, slot: ScheduleSlot, tenant: Tenant, now: datetime) -> bool:
        zone = ZoneInfo(tenant.timezone)
        return check_in_ready(booking, slot) and slot.starts_at.astimezone(zone).date() == now.astimezone(zone).date()

    @app.post("/api/v1/schedule/bookings/{booking_id}/check-in-code", responses=SERVICE_ERRORS,
              response_model_exclude_none=True)
    def issue_check_in_code(booking_id: UUID, request: Request, user_id: Principal,
                            db: Database, appointment_day: bool = False) -> AppointmentCheckInCredential:
        owned = select(ScheduleBooking).where(ScheduleBooking.id == booking_id, ScheduleBooking.customer_id == user_id)
        tenant_id = db.scalar(owned.with_only_columns(ScheduleBooking.tenant_id))
        if tenant_id is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        tenant = tenant_lock(db, tenant_id)
        booking = db.scalar(owned.with_for_update())
        if booking is None:
            raise check_in_unavailable()
        slot = get_slot(db, booking.slot_id, tenant_id)
        now = datetime.now(UTC)
        valid_from = None
        if appointment_day:
            zone = ZoneInfo(tenant.timezone)
            booking_day = slot.starts_at.astimezone(zone).date()
            days_ahead = (booking_day - now.astimezone(zone).date()).days
            if not check_in_ready(booking, slot) or not 1 <= days_ahead <= 366 or booking_day == date.max:
                raise check_in_unavailable()
            valid_from = datetime.combine(booking_day, time.min, zone).astimezone(UTC)
            expires_at = datetime.combine(booking_day + timedelta(days=1), time.min, zone).astimezone(UTC)
        else:
            if not check_in_eligible(booking, slot, tenant, now):
                raise check_in_unavailable()
            expires_at = now + timedelta(minutes=5)
        code = f"Appointment {token_urlsafe(32)}"
        booking.check_in_digest = digest(request, "appointment-check-in-v1", code)
        booking.check_in_expires_at = expires_at
        booking.check_in_version = booking.version
        db.commit()
        return AppointmentCheckInCredential(code=code, expires_at=expires_at, valid_from=valid_from)

    def resolve_check_in(payload: AppointmentCheckInCode, request: Request, user_id: UUID, db: Session,
                         tenant_id: UUID) -> tuple[ScheduleBooking, ScheduleSlot, Tenant]:
        # Authorize and lock the selected tenant before consulting any QR state.
        staff(db, tenant_id, user_id, operators)
        tenant = db.get(Tenant, tenant_id)
        booking = db.scalar(select(ScheduleBooking).where(
            ScheduleBooking.tenant_id == tenant_id,
            ScheduleBooking.check_in_digest == digest(request, "appointment-check-in-v1", payload.code),
        ).with_for_update())
        now = datetime.now(UTC)
        if (tenant is None or booking is None or booking.check_in_expires_at is None
                or booking.check_in_expires_at <= now or booking.check_in_version != booking.version):
            raise check_in_unavailable()
        slot = get_slot(db, booking.slot_id, tenant_id)
        if not check_in_eligible(booking, slot, tenant, now):
            raise check_in_unavailable()
        return booking, slot, tenant

    @app.post("/api/v1/schedule/appointment-check-in/preview", responses=SERVICE_ERRORS)
    def preview_check_in(payload: AppointmentCheckInCode, request: Request, user_id: Principal,
                         db: Database, tenant_id: TenantSelector) -> AppointmentCheckInPreview:
        booking, slot, tenant = resolve_check_in(payload, request, user_id, db, tenant_id)
        service = db.get(Service, slot.service_id)
        assert service is not None
        return AppointmentCheckInPreview(token_number=booking.token_number, service=service.name,
                                         starts_at=slot.starts_at, timezone=tenant.timezone)

    @app.post("/api/v1/schedule/appointment-check-in", responses=SERVICE_ERRORS)
    def redeem_check_in(payload: AppointmentCheckInRedemption, request: Request, user_id: Principal,
                        db: Database, tenant_id: TenantSelector) -> BookingView:
        booking, _, _ = resolve_check_in(payload, request, user_id, db, tenant_id)
        return update_booking(booking.id, BookingAction(action="start" if payload.start_service else "check_in",
                                                        expected_version=booking.version),
                              user_id, db, tenant_id, appointment_qr=True)

    @app.get("/api/v1/schedule/queue", responses=SERVICE_ERRORS)
    def queue_board(user_id: Principal, db: Database, tenant_id: TenantSelector,
                    day: Literal["today", "tomorrow", "upcoming", "date"] = "today",
                    selected_date: Annotated[date | None, Query(alias="date")] = None) -> list[BookingView]:
        if service_role(db, tenant_id, user_id, lock=False) not in operators:
            raise error(403, "PERMISSION_DENIED", "Permission denied.")
        tenant = db.get(Tenant, tenant_id)
        if tenant is None:
            raise error(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if (day == "date") != (selected_date is not None) or selected_date == date.max:
            raise error(422, "INVALID_QUEUE_DATE", "Supply a valid calendar date only with the custom date filter.")
        zone = ZoneInfo(tenant.timezone)
        today = datetime.now(zone).date()
        target = selected_date or (today + timedelta(days=1) if day in {"tomorrow", "upcoming"} else today)
        start = datetime.combine(target, time.min, zone)
        interval = ScheduleSlot.starts_at >= start
        if day != "upcoming":
            end = datetime.combine(target + timedelta(days=1), time.min, zone)
            if day == "today":
                interval = interval | ScheduleBooking.status.in_(ACTIVE)
            interval = interval & (ScheduleSlot.starts_at < end)
        rows = db.execute(select(ScheduleBooking, ScheduleSlot).join(ScheduleSlot,
            (ScheduleSlot.id == ScheduleBooking.slot_id) & (ScheduleSlot.tenant_id == tenant_id))
            .where(ScheduleBooking.tenant_id == tenant_id, interval)
            .order_by(ScheduleSlot.starts_at, ScheduleBooking.token_number).limit(100)).all()
        bookings = [booking for booking, _ in rows]
        ahead: dict[UUID, int] = {}
        views = slot_views(db, [slot for _, slot in rows], bookings=bookings, ahead=ahead)
        return [make_booking_view(booking, view, Forecast(view.estimated_start, view.estimated_finish,
            view.upper_finish), ahead.get(booking.id), None) for booking, view in zip(bookings, views, strict=True)]

    @app.post("/api/v1/schedule/queue/call-next", responses=SERVICE_ERRORS)
    def call_next(payload: CallNext, user_id: Principal, db: Database,
                  tenant_id: TenantSelector,
                  key: Annotated[str | None, Header(alias="Idempotency-Key", min_length=1, max_length=128)] = None,
                  ) -> BookingView:
        staff(db, tenant_id, user_id, operators)
        receipt = None
        if key is not None:
            request_hash = hashlib.sha256(payload.model_dump_json().encode()).hexdigest()
            recorded = db.get(ScheduleCallReceipt, (tenant_id, user_id, key))
            if recorded is not None:
                if recorded.request_hash != request_hash:
                    raise error(409, "IDEMPOTENCY_CONFLICT", "This key was used for a different queue command.")
                return BookingView.model_validate(recorded.response)
            receipt = ScheduleCallReceipt(tenant_id=tenant_id, actor_id=user_id, key=key, request_hash=request_hash)
        row = db.scalar(select(ScheduleBooking).join(ScheduleSlot, ScheduleSlot.id == ScheduleBooking.slot_id)
            .where(ScheduleBooking.tenant_id == tenant_id,
                   ScheduleSlot.professional_id == payload.professional_id,
                   ScheduleBooking.status.in_(ACTIVE))
            .order_by((ScheduleBooking.status == "serving").desc(), ScheduleSlot.starts_at,
                      ScheduleBooking.token_number).limit(1))
        if row is None or row.id != payload.expected_booking_id or row.version != payload.expected_version:
            raise error(409, "QUEUE_CHANGED", "Queue changed. Refresh before calling the next token.")
        if row.status != "checked_in":
            raise error(409, "QUEUE_BLOCKED", "Resolve the active or earlier reservation first.")
        return update_booking(row.id, BookingAction(action="start", expected_version=row.version),
                              user_id, db, tenant_id, receipt=receipt)
