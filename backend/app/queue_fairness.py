"""Tenant-scoped, observational queue aging. Never changes dispatch order."""

from datetime import UTC, date, datetime, time, timedelta
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import select, true
from sqlalchemy.orm import Session

from .models import LiveQueueSession, LiveQueueToken, Tenant
from .schemas import ApiSchema, UtcTimestamp
from .walk_in_dispatch_policy import DispatchGuidance, dispatch_guidance


PRIORITY_WAIT_LIMIT = timedelta(minutes=30)
PriorityGuard = Literal["long_wait", "wait_unknown"]


def priority_wait_guard(token: LiveQueueToken, now: datetime) -> PriorityGuard | None:
    # A rejoin goes to the back. Original ticket age is not continuous waiting.
    start = token.rejoined_at if token.queue_order != token.token_number else token.created_at
    if start is None or start > now:
        return "wait_unknown"
    return "long_wait" if now - start >= PRIORITY_WAIT_LIMIT else None


class QueueFairness(ApiSchema):
    business_date: date
    status: Literal["open", "paused", "closed"]
    as_of: UtcTimestamp
    waiting_count: int
    oldest_issued_minutes: int | None
    fifo_head_wait_minutes: int | None
    fifo_head_rejoined: bool
    next_is_priority: bool
    dispatch_guidance: DispatchGuidance


def queue_fairness(db: Session, tenant_id: UUID, session_id: UUID) -> QueueFairness:
    from .main import ApiError

    lane = LiveQueueSession
    token = LiveQueueToken
    # Fetch at most one queue's bounded waiting set in FIFO order. The lateral
    # snapshot binds the lane status/date and its waiting tokens to the same read.
    waiting = select(token.created_at, token.queue_order, token.token_number, token.rejoined_at,
                     token.priority_pending).where(
        token.tenant_id == lane.tenant_id, token.session_id == lane.id, token.status == "waiting",
    ).order_by(token.priority_pending.desc(), token.queue_order, token.token_number).limit(101).correlate(lane).lateral()
    rows = db.execute(select(
        lane.business_date, lane.status, Tenant.timezone, lane.service_id,
        waiting.c.created_at, waiting.c.queue_order, waiting.c.token_number, waiting.c.rejoined_at, waiting.c.priority_pending,
    ).select_from(lane).join(Tenant, Tenant.id == lane.tenant_id).outerjoin(waiting, true()).where(
        lane.id == session_id, lane.tenant_id == tenant_id, Tenant.status == "active",
    ).order_by(waiting.c.priority_pending.desc(), waiting.c.queue_order, waiting.c.token_number)).all()
    if not rows:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
    now = datetime.now(UTC)
    business_date, status, zone, service_id, head_issued, head_order, head_number, head_rejoined_at, priority = rows[0]
    tz = ZoneInfo(zone)
    if business_date != now.astimezone(tz).date():
        raise ApiError(409, "QUEUE_DAY_CHANGED", "Queue aging is only available for today's business date.")
    if len(rows) > 100:
        raise ApiError(409, "QUEUE_METRICS_UNAVAILABLE", "Queue aging is unavailable for this session.")
    head_rejoined = head_issued is not None and head_order != head_number

    def minutes_since(start: datetime) -> int:
        return max(0, int((now - start).total_seconds() // 60))

    # Older rejoined tokens lack a trustworthy timestamp. Never substitute issuance age.
    wait_started_at = head_rejoined_at if head_rejoined else head_issued
    issued = [row.created_at for row in rows if row.created_at is not None]
    guidance = dispatch_guidance(db, tenant_id, service_id, queue_status=status, has_waiting=bool(issued),
                                 now=now, day_end=datetime.combine(business_date + timedelta(days=1), time.min, tz))
    return QueueFairness.model_validate({
        "business_date": business_date,
        "status": status,
        "as_of": now,
        "waiting_count": len(issued),
        "oldest_issued_minutes": minutes_since(min(issued)) if issued else None,
        "fifo_head_wait_minutes": minutes_since(wait_started_at) if wait_started_at is not None else None,
        "fifo_head_rejoined": head_rejoined,
        "next_is_priority": bool(priority),
        "dispatch_guidance": guidance,
    })