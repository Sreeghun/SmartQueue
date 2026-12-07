"""Bounded rolling availability. PostgreSQL tenant locks serialize all slot writes."""
import logging
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from pydantic import Field
from sqlalchemy import select, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from .appointment_closures import closure_days, hits_closure, window_days
from .models import Professional, RecurringSchedule, ScheduleSlot, Service, Tenant
from .service_capacity import effective_walk_in_frequency
from .schemas import ApiSchema
from .slot_assignment import SlotAssignment, assignment_active, occupied_slots, same_slot
from .scheduling import generate_intervals, overlaps

log = logging.getLogger(__name__)


class RecurringPolicy(ApiSchema):
    first_date: date
    opens: time
    closes: time
    weekdays: list[Annotated[int, Field(strict=True, ge=0, le=6)]] = Field(min_length=1, max_length=7)
    break_start: time | None = None
    break_end: time | None = None
    buffer_min: int = Field(default=10, ge=0, le=120, strict=True)
    walk_in_every: int = Field(default=0, ge=0, le=30, strict=True)
    horizon_days: int = Field(default=31, ge=7, le=60, strict=True)
    closed_dates: list[date] = Field(default_factory=list, max_length=60)


class ReviseRecurring(RecurringPolicy, SlotAssignment):
    pass


class NewRecurring(ReviseRecurring):
    professional_id: UUID
    service_id: UUID


class RecurringView(NewRecurring):
    id: UUID
    active: bool
    next_refresh_at: datetime
    created: int
    existing: int
    conflicts: int
    skipped_days: int


def plan_rolling(policy: RecurringPolicy, now: datetime, timezone: ZoneInfo,
                 duration: int) -> tuple[list[tuple[datetime, datetime, str]], int]:
    """Return only future, business-local intervals; skip DST transition days safely."""
    today = now.astimezone(timezone).date()
    first = max(today, policy.first_date)
    last = today + timedelta(days=policy.horizon_days - 1)
    if duration < 15 or duration > 1440:
        raise ValueError("Recurring schedules require services of 15–1440 minutes.")
    # Validate policy even on a day not included in the working weekdays.
    per_day = _validate_hours(policy, duration)
    # Bound the *full* horizon, even when the initial first_date is later than today.
    max_days = max(sum((weekday + offset) % 7 in policy.weekdays
                       for offset in range(policy.horizon_days)) for weekday in range(7))
    if per_day * max_days > 2000:
        raise ValueError("Choose a shorter booking horizon; at most 2,000 future intervals per rule.")
    rows: list[tuple[datetime, datetime, str]] = []
    skipped = 0
    closed = set(policy.closed_dates)
    for offset in range(max(0, (last - first).days + 1)):
        day = first + timedelta(days=offset)
        if day in closed or day.weekday() not in policy.weekdays:
            continue
        try:
            day_rows = generate_intervals(day, day, policy.opens, policy.closes, set(policy.weekdays),
                                          timezone, duration, policy.buffer_min, policy.break_start,
                                          policy.break_end, policy.walk_in_every)
        except ValueError as exc:
            if "ambiguous or nonexistent" not in str(exc) and "timezone transition" not in str(exc):
                raise
            skipped += 1
            continue
        rows.extend(row for row in day_rows if row[0] > now)
    if len(rows) > 2000:
        raise ValueError("Choose a shorter booking horizon; at most 2,000 future intervals per rule.")
    return rows, skipped


def _validate_hours(policy: RecurringPolicy, duration: int) -> int:
    # UTC removes DST effects from structural validation, while preserving local clocks.
    sample = generate_intervals(date(2026, 1, 5), date(2026, 1, 5), policy.opens, policy.closes,
                       {0}, ZoneInfo("UTC"), duration, policy.buffer_min,
                       policy.break_start, policy.break_end, policy.walk_in_every)
    if not sample:
        raise ValueError("No interval fits the working hours and break.")
    return len(sample)


def materialize(db: Session, rule: RecurringSchedule, tenant: Tenant,
                service: Service, now: datetime) -> None:
    """Caller holds tenant row lock. Existing intervals are never changed or removed."""
    policy = RecurringPolicy.model_validate(rule.policy)
    policy = policy.model_copy(update={"walk_in_every": effective_walk_in_frequency(service.mode, policy.walk_in_every)})
    zone = ZoneInfo(tenant.timezone)
    planned, skipped = plan_rolling(policy, now, zone, service.duration_min)
    created = existing = conflicts = 0
    if planned:
        first, last = window_days(planned[0][0], planned[-1][1], zone)
        closed = closure_days(db, tenant.id, first, last)
        closed_start_days: set[date] = set()
        occupied = list(db.scalars(occupied_slots(
            tenant.id, rule.professional_id, rule.resource_id, planned[0][0], planned[-1][1],
        )))
        for start, end, allocation in planned:
            if allocation == "appointment" and hits_closure(start, end, zone, closed):
                closed_start_days.add(start.astimezone(zone).date())
                continue
            matches = [slot for slot in occupied if overlaps(start, end, slot.starts_at, slot.ends_at)]
            if matches:
                if len(matches) == 1 and same_slot(
                    matches[0], rule.professional_id, rule.service_id, rule.branch_id, rule.resource_id,
                    start, end, allocation, service.duration_min, policy.buffer_min,
                ):
                    existing += 1
                else:
                    conflicts += 1
                continue
            db.add(ScheduleSlot(id=uuid4(), tenant_id=tenant.id, professional_id=rule.professional_id,
                                branch_id=rule.branch_id, resource_id=rule.resource_id,
                                service_id=rule.service_id, starts_at=start, ends_at=end,
                                duration_min=service.duration_min, buffer_min=policy.buffer_min,
                                allocation=allocation, published=allocation == "appointment"))
            created += 1
        skipped += len(closed_start_days)
    rule.created = created
    rule.existing = existing
    rule.conflicts = conflicts
    rule.skipped_days = skipped
    rule.next_refresh_at = now + timedelta(hours=6)


def refresh_due(engine: Engine) -> None:
    """Bound each sweep; multiple API workers serialize on the same tenant row."""
    now = datetime.now(UTC)
    with Session(engine) as db:
        due = list(db.execute(select(RecurringSchedule.id, RecurringSchedule.tenant_id).where(
            RecurringSchedule.active, RecurringSchedule.next_refresh_at <= now,
        ).order_by(RecurringSchedule.next_refresh_at, RecurringSchedule.id).limit(8)))
    for rule_id, tenant_id in due:
        try:
            with Session(engine) as db:
                db.execute(text("SET LOCAL lock_timeout = '2s'"))
                db.execute(text("SET LOCAL statement_timeout = '30s'"))
                tenant = db.scalar(select(Tenant).where(Tenant.id == tenant_id).with_for_update())
                rule = db.get(RecurringSchedule, rule_id)
                if tenant is None or rule is None or not rule.active or rule.next_refresh_at > now:
                    continue
                service = db.get(Service, rule.service_id)
                professional = db.get(Professional, rule.professional_id)
                if (tenant.status != "active" or service is None or professional is None or
                    not service.active or not professional.active or
                    not assignment_active(db, tenant_id, rule.branch_id, rule.resource_id)):
                    rule.next_refresh_at = now + timedelta(hours=6)
                else:
                    try:
                        materialize(db, rule, tenant, service, now)
                    except ValueError:
                        # No automatic policy correction; retain existing slots and retry later.
                        log.warning("Recurring availability policy requires review")
                        rule.next_refresh_at = now + timedelta(hours=6)
                db.commit()
        except SQLAlchemyError:
            log.warning("Recurring availability refresh unavailable; will retry")
