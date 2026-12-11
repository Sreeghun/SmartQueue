"""Manager-controlled service queue sessions, independent of appointment mutations."""
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import FastAPI, Header, Response
from pydantic import Field, field_validator
from sqlalchemy import exists, func, literal, select, union_all, update
from sqlalchemy.orm import Session

from .models import LiveQueueSession, LiveQueueToken, ScheduleBooking, ScheduleSlot, Service, Tenant, WalkInRejoinPolicy
from .queue_fairness import PriorityGuard, QueueFairness, priority_wait_guard, queue_fairness
from .schemas import ApiSchema, UtcTimestamp
from .staff_api import audit

ACTIVE_STATES = ("open", "paused")
CLOSED_TICKET_HISTORY_LIMIT = 50
KIOSK_ISSUANCE_KEY_PREFIX = "kiosk:"
Key = Annotated[str, Header(alias="Idempotency-Key", min_length=1, max_length=128)]
TRANSITIONS = {
    ("open", "pause"): "paused",
    ("paused", "resume"): "open",
    ("open", "close"): "closed",
    ("paused", "close"): "closed",
}


class OpenQueueSession(ApiSchema):
    service_id: UUID


class ChangeQueueSession(ApiSchema):
    action: Literal["pause", "resume", "close"]
    expected_version: int = Field(strict=True, ge=1)


class QueueSessionView(ApiSchema):
    id: UUID
    service_id: UUID
    business_date: date
    status: str
    version: int


class ChangeWaitingToken(ApiSchema):
    expected_version: int = Field(strict=True, ge=1)


class PrioritizeWaitingToken(ChangeWaitingToken):
    expected_head_id: UUID
    expected_head_version: int = Field(strict=True, ge=1)
    reason: Literal["accessibility_support", "service_recovery"]


class WaitingTokenView(ApiSchema):
    id: UUID
    token_number: int
    status: str
    version: int
    priority_pending: bool = False
    priority_bypassed: bool = False


class WaitingTokenListItem(WaitingTokenView):
    priority_wait_guard: PriorityGuard | None = None


class ClosedTicketView(ApiSchema):
    token_number: int
    cancelled_at: UtcTimestamp


class ClosedTicketHistory(ApiSchema):
    items: list[ClosedTicketView]
    capped: bool


class ClosureView(ApiSchema):
    token_number: int
    status: Literal["cancelled", "completed"]
    closed_at: UtcTimestamp


class ClosureHistory(ApiSchema):
    items: list[ClosureView]
    capped: bool


class RejoinPolicyView(ApiSchema):
    window_minutes: int | None = None
    version: int = 1


class ChangeRejoinPolicy(ApiSchema):
    window_minutes: Annotated[int, Field(strict=True, ge=0, le=120)] | None
    expected_version: int = Field(strict=True, ge=1, le=2_147_483_647)

    @field_validator("window_minutes")
    @classmethod
    def valid_window(cls, value: int | None) -> int | None:
        if value is not None and 0 < value < 5:
            raise ValueError("Choose a window of at least five minutes, same-day, or disabled.")
        return value


RejoinBlock = Literal["already_rejoined", "disabled", "window_expired", "unknown_missed_time", "inactive_queue"]


class MissedTokenView(WaitingTokenView):
    rejoin_block: RejoinBlock | None


def rejoin_block(row: LiveQueueToken, policy: RejoinPolicyView, now: datetime, *, active: bool) -> RejoinBlock | None:
    if not active:
        return "inactive_queue"
    if row.queue_order != row.token_number:
        return "already_rejoined"
    if policy.window_minutes is None:
        return None
    if policy.window_minutes == 0:
        return "disabled"
    if row.skipped_at is None or row.skipped_at > now:
        return "unknown_missed_time"
    if now >= row.skipped_at + timedelta(minutes=policy.window_minutes):
        return "window_expired"
    return None


def current_rejoin_policy(db: Session, tenant_id: UUID) -> RejoinPolicyView:
    row = db.get(WalkInRejoinPolicy, tenant_id)
    return RejoinPolicyView(window_minutes=row.window_minutes, version=row.version) if row else RejoinPolicyView()


def require_queue_service(db: Session, tenant_id: UUID, service_id: UUID) -> None:
    from .main import ApiError

    mode = db.scalar(select(Service.mode).where(Service.id == service_id, Service.tenant_id == tenant_id,
                                                Service.active))
    if mode is None:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
    if mode == "appointment_only":
        raise ApiError(409, "SERVICE_MODE_CONFLICT", "This service accepts appointments only.")


def allocate_waiting_token(db: Session, lane: LiveQueueSession, actor_id: UUID, key: str, *,
                           now: datetime, kiosk: bool = False) -> LiveQueueToken:
    """Create one waiting token while the caller holds the tenant row lock; never commit here."""
    from .main import ApiError

    tenant_id, session_id = lane.tenant_id, lane.id
    if lane.status == "closed":
        raise ApiError(409, "QUEUE_CLOSED", "This queue is closed.")
    if kiosk and lane.status != "open":
        raise ApiError(409, "KIOSK_PAUSED", "This kiosk is not accepting walk-ins.")
    tenant = db.get(Tenant, tenant_id)
    if tenant is None:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
    require_queue_service(db, tenant_id, lane.service_id)
    if lane.business_date != now.astimezone(ZoneInfo(tenant.timezone)).date():
        raise ApiError(409, "QUEUE_DAY_CHANGED", "Resolve the previous day's queue before taking new walk-ins.")
    for waiting_only, limit, code, message in (
        (True, 100, "QUEUE_WAITING_LIMIT", "This queue is at its waiting-token limit."),
        (False, 500, "QUEUE_ISSUE_LIMIT", "This session has reached its token issue limit."),
    ):
        count_query = select(func.count()).select_from(LiveQueueToken).where(
            LiveQueueToken.tenant_id == tenant_id, LiveQueueToken.session_id == session_id)
        if waiting_only:
            count_query = count_query.where(LiveQueueToken.status == "waiting")
        if (db.scalar(count_query) or 0) >= limit:
            raise ApiError(409, code, message)
    # Reuse reservation numbering. A general token is not a slot allocation.
    number = db.execute(update(Tenant).where(Tenant.id == tenant_id)
                        .values(last_booking_token=Tenant.last_booking_token + 1)
                        .returning(Tenant.last_booking_token)).scalar_one()
    row = LiveQueueToken(id=uuid4(), tenant_id=tenant_id, session_id=session_id, issued_by=actor_id,
                         token_number=number, queue_order=number, idempotency_key=key, status="waiting", version=1,
                         priority_pending=False, priority_bypassed=False)
    db.add(row)
    detail: dict[str, object] = {"session_id": str(session_id)}
    if kiosk:
        detail["source"] = "kiosk"
    audit(db, tenant_id, actor_id, "waiting_token_issued", row.id, detail)
    return row


def install_live_queue_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    def authorize(db: Session, tenant_id: UUID, user_id: UUID, *, write: bool) -> None:
        permitted = {"owner", "manager"} if write else {"owner", "manager", "receptionist"}
        if service_role(db, tenant_id, user_id) not in permitted:
            raise ApiError(403, "PERMISSION_DENIED", "This queue session action requires authorized staff.")

    def unavailable() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    def view(row: LiveQueueSession) -> QueueSessionView:
        return QueueSessionView(id=row.id, service_id=row.service_id, business_date=row.business_date,
                                status=row.status, version=row.version)

    @app.get("/api/v1/queue/walk-in-rejoin-policy", responses=SERVICE_ERRORS)
    def read_rejoin_policy(user_id: Principal, db: Database, tenant_id: TenantSelector,
                           response: Response) -> RejoinPolicyView:
        authorize(db, tenant_id, user_id, write=True)
        response.headers["Cache-Control"] = "no-store, private"
        return current_rejoin_policy(db, tenant_id)

    @app.put("/api/v1/queue/walk-in-rejoin-policy", responses=SERVICE_ERRORS)
    def save_rejoin_policy(payload: ChangeRejoinPolicy, user_id: Principal, db: Database,
                           tenant_id: TenantSelector, response: Response) -> RejoinPolicyView:
        # Same tenant-first lock held by skipping, rejoining and queue dispatch.
        authorize(db, tenant_id, user_id, write=True)
        response.headers["Cache-Control"] = "no-store, private"
        current = current_rejoin_policy(db, tenant_id)
        if current.version != payload.expected_version:
            raise ApiError(409, "STALE_VERSION", "Reload the rejoin policy before saving.")
        if current.window_minutes == payload.window_minutes:
            return current
        setting = db.get(WalkInRejoinPolicy, tenant_id)
        next_policy = RejoinPolicyView(window_minutes=payload.window_minutes, version=current.version + 1)
        if setting is None:
            db.add(WalkInRejoinPolicy(tenant_id=tenant_id, **next_policy.model_dump()))
        else:
            setting.version = next_policy.version
            setting.window_minutes = next_policy.window_minutes
        audit(db, tenant_id, user_id, "walk_in_rejoin_policy_updated", tenant_id,
              {"before": current.model_dump(), "after": next_policy.model_dump()})
        db.commit()
        return next_policy

    @app.get("/api/v1/queue/sessions", responses=SERVICE_ERRORS)
    def list_queue_sessions(user_id: Principal, db: Database, tenant_id: TenantSelector) -> list[QueueSessionView]:
        authorize(db, tenant_id, user_id, write=False)
        return [view(row) for row in db.scalars(select(LiveQueueSession).where(
            LiveQueueSession.tenant_id == tenant_id, LiveQueueSession.status.in_(ACTIVE_STATES))
            .order_by(LiveQueueSession.business_date.desc(), LiveQueueSession.id).limit(100))]

    @app.post("/api/v1/queue/sessions", status_code=201, responses=SERVICE_ERRORS)
    def open_queue_session(payload: OpenQueueSession, user_id: Principal, db: Database,
                           tenant_id: TenantSelector) -> QueueSessionView:
        # service_role takes the tenant lock before checking membership.
        authorize(db, tenant_id, user_id, write=True)
        tenant = db.get(Tenant, tenant_id)
        if tenant is None:
            raise unavailable()
        service = payload.service_id
        require_queue_service(db, tenant_id, service)
        active = db.scalar(select(LiveQueueSession.id).where(
            LiveQueueSession.tenant_id == tenant_id, LiveQueueSession.service_id == service,
            LiveQueueSession.status.in_(ACTIVE_STATES)))
        if active is not None:
            raise ApiError(409, "QUEUE_SESSION_EXISTS", "This service already has an open or paused queue.")
        today = datetime.now(UTC).astimezone(ZoneInfo(tenant.timezone)).date()
        count = db.scalar(select(func.count()).select_from(LiveQueueSession).where(
            LiveQueueSession.tenant_id == tenant_id, LiveQueueSession.business_date == today)) or 0
        if count >= 100:
            raise ApiError(429, "QUEUE_SESSION_LIMIT", "This business has reached the daily queue session limit.")
        live_count = db.scalar(select(func.count()).select_from(LiveQueueSession).where(
            LiveQueueSession.tenant_id == tenant_id, LiveQueueSession.status.in_(ACTIVE_STATES))) or 0
        if live_count >= 100:
            raise ApiError(409, "ACTIVE_QUEUE_LIMIT", "Close an active queue before opening another.")
        row = LiveQueueSession(id=uuid4(), tenant_id=tenant_id, service_id=service, business_date=today,
                               status="open", version=1)
        db.add(row)
        audit(db, tenant_id, user_id, "queue_session_opened", row.id, {"service_id": str(service)})
        result = view(row)
        db.commit()
        return result

    @app.patch("/api/v1/queue/sessions/{session_id}", responses=SERVICE_ERRORS)
    def change_queue_session(session_id: UUID, payload: ChangeQueueSession, user_id: Principal,
                             db: Database, tenant_id: TenantSelector) -> QueueSessionView:
        authorize(db, tenant_id, user_id, write=True)
        row = db.scalar(select(LiveQueueSession).where(LiveQueueSession.id == session_id,
                                                       LiveQueueSession.tenant_id == tenant_id).with_for_update())
        if row is None:
            raise unavailable()
        if row.version != payload.expected_version:
            raise ApiError(409, "STALE_VERSION", "Refresh the queue before retrying.")
        status = TRANSITIONS.get((row.status, payload.action))
        if status is None:
            raise ApiError(409, "INVALID_QUEUE_TRANSITION", "This queue session cannot perform that action.")
        if status == "open":
            tenant = db.get(Tenant, tenant_id)
            if tenant is None:
                raise unavailable()
            if row.business_date != datetime.now(UTC).astimezone(ZoneInfo(tenant.timezone)).date():
                raise ApiError(409, "QUEUE_DAY_CHANGED",
                               "Resolve and close the previous day's queue before opening today's queue.")
            require_queue_service(db, tenant_id, row.service_id)
        if status == "closed" and db.scalar(select(exists().where(
                LiveQueueToken.tenant_id == tenant_id, LiveQueueToken.session_id == session_id,
                (LiveQueueToken.status == "waiting") | exists().where(
                    ScheduleBooking.tenant_id == tenant_id, ScheduleBooking.live_queue_token_id == LiveQueueToken.id,
                    ScheduleBooking.status.in_(("checked_in", "serving")))))):
            raise ApiError(409, "QUEUE_HAS_WAITING_TOKENS", "Resolve waiting and active tokens before closing this queue.")
        previous = row.status
        row.status = status
        row.version += 1
        if status == "closed":
            row.closed_at = datetime.now(UTC)
        audit(db, tenant_id, user_id, "queue_session_changed", row.id,
              {"from": previous, "to": status, "version": row.version})
        result = view(row)
        db.commit()
        return result


    def token_view(row: LiveQueueToken) -> WaitingTokenView:
        return WaitingTokenView(id=row.id, token_number=row.token_number, status=row.status, version=row.version,
                                priority_pending=row.priority_pending, priority_bypassed=row.priority_bypassed)

    def session_for_token(db: Session, tenant_id: UUID, session_id: UUID) -> LiveQueueSession:
        row = db.scalar(select(LiveQueueSession).where(LiveQueueSession.id == session_id,
            LiveQueueSession.tenant_id == tenant_id))
        if row is None:
            raise unavailable()
        return row

    @app.get("/api/v1/queue/sessions/{session_id}/fairness", responses=SERVICE_ERRORS)
    def fairness(session_id: UUID, user_id: Principal, db: Database, tenant_id: TenantSelector,
                 response: Response) -> QueueFairness:
        response.headers["Cache-Control"] = "private, no-store"
        if service_role(db, tenant_id, user_id, lock=False) not in {"owner", "manager", "receptionist"}:
            raise ApiError(403, "PERMISSION_DENIED", "Only authorized staff can view queue aging.")
        return queue_fairness(db, tenant_id, session_id)

    @app.get("/api/v1/queue/sessions/{session_id}/tokens", responses=SERVICE_ERRORS,
             response_model_exclude_none=True)
    def waiting_tokens(session_id: UUID, user_id: Principal, db: Database,
                       tenant_id: TenantSelector, response: Response) -> list[WaitingTokenListItem]:
        authorize(db, tenant_id, user_id, write=False)
        session_for_token(db, tenant_id, session_id)
        query = select(LiveQueueToken).where(LiveQueueToken.tenant_id == tenant_id,
            LiveQueueToken.session_id == session_id, LiveQueueToken.status == "waiting")
        response.headers["Cache-Control"] = "private, no-store"
        rows = list(db.scalars(query.order_by(LiveQueueToken.priority_pending.desc(),
            LiveQueueToken.queue_order, LiveQueueToken.token_number).limit(100)))
        now = datetime.now(UTC)
        return [WaitingTokenListItem(**token_view(row).model_dump(),
                 priority_wait_guard=priority_wait_guard(row, now) if index == 0 and not row.priority_pending else None)
                for index, row in enumerate(rows)]

    @app.get("/api/v1/queue/sessions/{session_id}/closed-tickets", responses=SERVICE_ERRORS)
    def closed_tickets(session_id: UUID, user_id: Principal, db: Database,
                       tenant_id: TenantSelector, response: Response,
                       include_completed: bool = False) -> ClosedTicketHistory | ClosureHistory:
        # Counter operators may see only their own station; history is a broader staff view.
        if service_role(db, tenant_id, user_id, lock=False) not in {"owner", "manager", "receptionist"}:
            raise ApiError(403, "PERMISSION_DENIED", "Only authorized staff can view closed tickets.")
        lane = session_for_token(db, tenant_id, session_id)
        tenant = db.get(Tenant, tenant_id)
        if tenant is None:
            raise unavailable()
        response.headers["Cache-Control"] = "private, no-store"
        zone = ZoneInfo(tenant.timezone)
        today = datetime.now(UTC).astimezone(zone).date()
        if lane.business_date != today:
            if include_completed:
                return ClosureHistory(items=[], capped=False)
            return ClosedTicketHistory(items=[], capped=False)

        start = datetime.combine(today, time.min, zone)
        end = datetime.combine(today + timedelta(days=1), time.min, zone)
        if include_completed:
            cancelled = select(LiveQueueToken.token_number.label("number"),
                LiveQueueToken.cancelled_at.label("closed_at"), literal("cancelled").label("effect")).where(
                LiveQueueToken.tenant_id == tenant_id, LiveQueueToken.session_id == lane.id,
                LiveQueueToken.status == "cancelled", LiveQueueToken.cancelled_at >= start,
                LiveQueueToken.cancelled_at < end,
            )
            completed = select(LiveQueueToken.token_number.label("number"),
                ScheduleBooking.actual_finish.label("closed_at"), literal("completed").label("effect")).join(
                ScheduleBooking, (ScheduleBooking.tenant_id == LiveQueueToken.tenant_id)
                & (ScheduleBooking.live_queue_token_id == LiveQueueToken.id)
                & (ScheduleBooking.token_number == LiveQueueToken.token_number),
            ).join(ScheduleSlot, (ScheduleSlot.tenant_id == ScheduleBooking.tenant_id)
                & (ScheduleSlot.id == ScheduleBooking.slot_id)).where(
                LiveQueueToken.tenant_id == tenant_id, LiveQueueToken.session_id == lane.id,
                LiveQueueToken.status == "called", ScheduleBooking.status == "completed",
                ScheduleBooking.source == "reception", ScheduleBooking.customer_id.is_(None),
                ScheduleBooking.dependent_id.is_(None), ScheduleBooking.group_id.is_(None),
                ScheduleSlot.service_id == lane.service_id, ScheduleSlot.allocation == "walk_in",
                ScheduleBooking.actual_start <= ScheduleBooking.actual_finish,
                ScheduleBooking.actual_finish >= start, ScheduleBooking.actual_finish < end,
            )
            combined = union_all(cancelled, completed).subquery()
            events = db.execute(select(combined.c.number, combined.c.closed_at, combined.c.effect)
                .order_by(combined.c.closed_at.desc(), combined.c.number.desc())
                .limit(CLOSED_TICKET_HISTORY_LIMIT + 1)).all()
            return ClosureHistory(items=[
                ClosureView(token_number=number, closed_at=when, status="completed" if effect == "completed" else "cancelled")
                for number, when, effect in events[:CLOSED_TICKET_HISTORY_LIMIT]
            ], capped=len(events) > CLOSED_TICKET_HISTORY_LIMIT)

        rows = db.execute(select(LiveQueueToken.token_number, LiveQueueToken.cancelled_at).where(
            LiveQueueToken.tenant_id == tenant_id, LiveQueueToken.session_id == lane.id,
            LiveQueueToken.status == "cancelled", LiveQueueToken.cancelled_at >= start,
            LiveQueueToken.cancelled_at < end,
        ).order_by(LiveQueueToken.cancelled_at.desc(), LiveQueueToken.token_number.desc())
            .limit(CLOSED_TICKET_HISTORY_LIMIT + 1)).all()
        return ClosedTicketHistory(items=[
            ClosedTicketView(token_number=number, cancelled_at=cancelled_at)
            for number, cancelled_at in rows[:CLOSED_TICKET_HISTORY_LIMIT] if cancelled_at is not None
        ], capped=len(rows) > CLOSED_TICKET_HISTORY_LIMIT)

    @app.get("/api/v1/queue/sessions/{session_id}/skipped-tokens", responses=SERVICE_ERRORS)
    def skipped_walk_ins(session_id: UUID, user_id: Principal, db: Database,
                         tenant_id: TenantSelector, response: Response) -> list[MissedTokenView]:
        authorize(db, tenant_id, user_id, write=False)
        lane = session_for_token(db, tenant_id, session_id)
        tenant = db.get(Tenant, tenant_id)
        if tenant is None:
            raise unavailable()
        response.headers["Cache-Control"] = "no-store, private"
        now = datetime.now(UTC)
        active = lane.status in ACTIVE_STATES and lane.business_date == now.astimezone(ZoneInfo(tenant.timezone)).date()
        policy = current_rejoin_policy(db, tenant_id)
        rows = db.scalars(select(LiveQueueToken).where(LiveQueueToken.tenant_id == tenant_id,
            LiveQueueToken.session_id == session_id, LiveQueueToken.status == "skipped"
        ).order_by(LiveQueueToken.token_number).limit(100))
        return [MissedTokenView(**token_view(row).model_dump(), rejoin_block=rejoin_block(
            row, policy, now, active=active,
        )) for row in rows]

    @app.patch("/api/v1/queue/sessions/{session_id}/tokens/{token_id}/priority", responses=SERVICE_ERRORS)
    def prioritize_waiting_token(session_id: UUID, token_id: UUID, payload: PrioritizeWaitingToken,
                                 user_id: Principal, db: Database, tenant_id: TenantSelector,
                                 response: Response) -> WaitingTokenView:
        # Manager authorization takes the same tenant lock as dispatch, issue and rejoin.
        authorize(db, tenant_id, user_id, write=True)
        response.headers["Cache-Control"] = "private, no-store"
        lane = session_for_token(db, tenant_id, session_id)
        require_queue_service(db, tenant_id, lane.service_id)
        tenant = db.get(Tenant, tenant_id)
        if tenant is None:
            raise unavailable()
        if lane.status != "open" or lane.business_date != datetime.now(UTC).astimezone(ZoneInfo(tenant.timezone)).date():
            raise ApiError(409, "QUEUE_NOT_DISPATCHABLE", "Priority requires today's open service queue.")
        waiting = select(LiveQueueToken).where(LiveQueueToken.tenant_id == tenant_id,
            LiveQueueToken.session_id == session_id, LiveQueueToken.status == "waiting")
        target = db.scalar(waiting.where(LiveQueueToken.id == token_id).with_for_update())
        if target is None:
            raise unavailable()
        head = db.scalar(waiting.order_by(LiveQueueToken.priority_pending.desc(),
            LiveQueueToken.queue_order, LiveQueueToken.token_number).limit(1).with_for_update())
        if head is None or (head.id, head.version, target.version) != (
                payload.expected_head_id, payload.expected_head_version, payload.expected_version):
            raise ApiError(409, "QUEUE_CHANGED", "Refresh the waiting list before reviewing priority.")
        if head.id == target.id or head.priority_pending or head.priority_bypassed:
            raise ApiError(409, "PRIORITY_UNAVAILABLE", "The next waiting ticket is protected from another bypass.")
        wait_guard = priority_wait_guard(head, datetime.now(UTC))
        if wait_guard is not None:
            message = ("The next ticket has waited at least 30 minutes and cannot be passed over."
                       if wait_guard == "long_wait" else
                       "The next ticket's current wait is unknown and cannot be passed over.")
            raise ApiError(409, "QUEUE_HEAD_WAIT_PROTECTED", message)
        head.priority_bypassed = True
        head.version += 1
        target.priority_pending = True
        target.version += 1
        audit(db, tenant_id, user_id, "waiting_token_prioritized", target.id, {
            "session_id": str(session_id), "bypassed_token_id": str(head.id), "reason": payload.reason,
            "target_version": target.version, "head_version": head.version,
        })
        result = token_view(target)
        db.commit()
        return result

    @app.patch("/api/v1/queue/sessions/{session_id}/tokens/{token_id}/rejoin", responses=SERVICE_ERRORS)
    def rejoin_walk_in(session_id: UUID, token_id: UUID, payload: ChangeWaitingToken,
                       user_id: Principal, db: Database, tenant_id: TenantSelector) -> WaitingTokenView:
        authorize(db, tenant_id, user_id, write=False)
        lane = session_for_token(db, tenant_id, session_id)
        row = db.scalar(select(LiveQueueToken).where(LiveQueueToken.tenant_id == tenant_id,
            LiveQueueToken.session_id == session_id, LiveQueueToken.id == token_id).with_for_update())
        tenant = db.get(Tenant, tenant_id)
        if row is None or tenant is None:
            raise unavailable()
        require_queue_service(db, tenant_id, lane.service_id)
        now = datetime.now(UTC)
        if lane.status not in ACTIVE_STATES or lane.business_date != now.astimezone(ZoneInfo(tenant.timezone)).date():
            raise ApiError(409, "QUEUE_NOT_REJOINABLE", "Rejoin is only available in today's active queue.")
        if row.status != "skipped" or row.version != payload.expected_version:
            raise ApiError(409, "TOKEN_CHANGED", "This skipped token has changed. Refresh before retrying.")
        block = rejoin_block(row, current_rejoin_policy(db, tenant_id), now, active=True)
        if block == "already_rejoined":
            raise ApiError(409, "REJOIN_LIMIT", "This token has already rejoined once.")
        if block == "disabled":
            raise ApiError(409, "REJOIN_DISABLED", "This business does not allow missed tickets to rejoin.")
        if block in ("window_expired", "unknown_missed_time"):
            raise ApiError(409, "REJOIN_WINDOW_CLOSED", "This missed ticket is outside the confirmed rejoin window.")
        waiting = db.scalar(select(func.count()).select_from(LiveQueueToken).where(
            LiveQueueToken.tenant_id == tenant_id, LiveQueueToken.session_id == session_id,
            LiveQueueToken.status == "waiting")) or 0
        if waiting >= 100:
            raise ApiError(409, "QUEUE_WAITING_LIMIT", "This queue is at its waiting-token limit.")
        # Consume a monotone order value without changing the patron's visible ticket.
        row.queue_order = db.execute(update(Tenant).where(Tenant.id == tenant_id)
            .values(last_booking_token=Tenant.last_booking_token + 1).returning(Tenant.last_booking_token)).scalar_one()
        row.status = "waiting"
        row.rejoined_at = now
        row.version += 1
        audit(db, tenant_id, user_id, "waiting_token_rejoined", row.id, {"session_id": str(session_id),
              "position": "back_of_queue", "version": row.version})
        result = token_view(row)
        db.commit()
        return result

    @app.post("/api/v1/queue/sessions/{session_id}/tokens", status_code=201, responses=SERVICE_ERRORS)
    def issue_waiting_token(session_id: UUID, user_id: Principal, db: Database,
                            tenant_id: TenantSelector, key: Key) -> WaitingTokenView:
        # Same tenant-first lock as reservation checkout and queue state actions.
        authorize(db, tenant_id, user_id, write=False)
        if key.startswith(KIOSK_ISSUANCE_KEY_PREFIX):
            raise ApiError(422, "INVALID_REQUEST_KEY", "This idempotency key prefix is reserved.")
        lane = session_for_token(db, tenant_id, session_id)
        previous = db.scalar(select(LiveQueueToken).where(
            LiveQueueToken.tenant_id == tenant_id, LiveQueueToken.session_id == session_id,
            LiveQueueToken.issued_by == user_id, LiveQueueToken.idempotency_key == key))
        if previous is not None:
            return token_view(previous)
        row = allocate_waiting_token(db, lane, user_id, key, now=datetime.now(UTC))
        result = token_view(row)
        db.commit()
        return result

    @app.patch("/api/v1/queue/sessions/{session_id}/tokens/{token_id}/cancel", responses=SERVICE_ERRORS)
    def cancel_waiting_token(session_id: UUID, token_id: UUID, payload: ChangeWaitingToken,
                             user_id: Principal, db: Database, tenant_id: TenantSelector) -> WaitingTokenView:
        authorize(db, tenant_id, user_id, write=False)
        session_for_token(db, tenant_id, session_id)
        row = db.scalar(select(LiveQueueToken).where(LiveQueueToken.tenant_id == tenant_id,
            LiveQueueToken.session_id == session_id, LiveQueueToken.id == token_id).with_for_update())
        if row is None:
            raise unavailable()
        if row.version != payload.expected_version or row.status != "waiting":
            raise ApiError(409, "TOKEN_CHANGED", "This waiting token has changed. Refresh before retrying.")
        row.status = "cancelled"
        row.priority_pending = False
        row.version += 1
        row.cancelled_at = datetime.now(UTC)
        audit(db, tenant_id, user_id, "waiting_token_cancelled", row.id, {"session_id": str(session_id)})
        result = token_view(row)
        db.commit()
        return result

    @app.patch("/api/v1/queue/sessions/{session_id}/tokens/{token_id}/close-missed", responses=SERVICE_ERRORS)
    def close_missed_call(session_id: UUID, token_id: UUID, payload: ChangeWaitingToken,
                          user_id: Principal, db: Database, tenant_id: TenantSelector) -> WaitingTokenView:
        authorize(db, tenant_id, user_id, write=False)
        lane = session_for_token(db, tenant_id, session_id)
        row = db.scalar(select(LiveQueueToken).where(LiveQueueToken.tenant_id == tenant_id,
            LiveQueueToken.session_id == session_id, LiveQueueToken.id == token_id).with_for_update())
        tenant = db.get(Tenant, tenant_id)
        if row is None or tenant is None:
            raise unavailable()
        now = datetime.now(UTC)
        if lane.status not in ACTIVE_STATES or lane.business_date != now.astimezone(ZoneInfo(tenant.timezone)).date():
            raise ApiError(409, "QUEUE_NOT_ACTIVE", "Close a missed call in today's active queue.")
        if row.version != payload.expected_version or row.status != "skipped":
            raise ApiError(409, "TOKEN_CHANGED", "This missed ticket has changed. Refresh before retrying.")
        row.status = "cancelled"
        row.version += 1
        row.cancelled_at = now
        audit(db, tenant_id, user_id, "waiting_token_missed_closed", row.id,
              {"session_id": str(session_id), "version": row.version})
        result = token_view(row)
        db.commit()
        return result
