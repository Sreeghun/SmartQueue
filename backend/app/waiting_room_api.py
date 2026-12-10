"""Minimal public waiting room without access to customer or appointment records."""
import hashlib
import re
import secrets
from datetime import UTC, datetime, time, timedelta
from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import FastAPI, Header, Response
from sqlalchemy import func, select, true
from sqlalchemy.orm import Session

from .models import LiveQueueSession, LiveQueueToken, ScheduleBooking, Service, ServiceCounter, Tenant, WaitingRoomGrant
from .schemas import ApiSchema
from .staff_api import audit

CURRENT = ("open", "paused")
KEY_PATTERN = re.compile(r"Display ([A-Za-z0-9_-]{43})")


def key_digest(key: str) -> str:
    return hashlib.sha256(key.encode("ascii")).hexdigest()


class StationLabel(ApiSchema):
    counter: str
    internal_name: str


class DisplayState(ApiSchema):
    enabled: bool
    expires_at: datetime | None = None
    stations: list[StationLabel]


class DisplayStarted(DisplayState):
    display_key: str


class AnnouncedToken(ApiSchema):
    token_number: int
    counter: str
    state: str


class DisplayView(ApiSchema):
    tokens: list[AnnouncedToken]


def install_waiting_room_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    def hidden() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Waiting-room display unavailable.")

    def no_store(response: Response) -> None:
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"

    def manage(db: Session, tenant_id: UUID, user_id: UUID, session_id: UUID) -> LiveQueueSession:
        if service_role(db, tenant_id, user_id) not in {"owner", "manager"}:
            raise ApiError(403, "PERMISSION_DENIED", "Only owners and managers may manage the display.")
        lane = db.scalar(select(LiveQueueSession).where(LiveQueueSession.tenant_id == tenant_id,
                                                        LiveQueueSession.id == session_id))
        if lane is None:
            raise hidden()
        return lane

    def staff_labels(db: Session, lane: LiveQueueSession) -> list[StationLabel]:
        counters = db.scalars(select(ServiceCounter.name).where(ServiceCounter.tenant_id == lane.tenant_id,
            ServiceCounter.service_id == lane.service_id).order_by(ServiceCounter.created_at, ServiceCounter.id))
        return [StationLabel(counter=f"Counter {n}", internal_name=name) for n, name in enumerate(counters, 1)]

    def view(db: Session, lane: LiveQueueSession, grant: WaitingRoomGrant | None) -> DisplayState:
        enabled = bool(grant and grant.revoked_at is None and grant.expires_at > datetime.now(UTC)
                       and lane.status in CURRENT)
        return DisplayState(enabled=enabled, expires_at=grant.expires_at.astimezone(UTC) if enabled and grant else None,
                            stations=staff_labels(db, lane))

    @app.get("/api/v1/queue/sessions/{session_id}/display", responses=SERVICE_ERRORS)
    def display_status(session_id: UUID, user_id: Principal, db: Database, tenant_id: TenantSelector,
                       response: Response) -> DisplayState:
        lane = manage(db, tenant_id, user_id, session_id)
        no_store(response)
        return view(db, lane, db.get(WaitingRoomGrant, (tenant_id, session_id)))

    @app.post("/api/v1/queue/sessions/{session_id}/display", responses=SERVICE_ERRORS)
    def start_display(session_id: UUID, user_id: Principal, db: Database, tenant_id: TenantSelector,
                      response: Response) -> DisplayStarted:
        lane = manage(db, tenant_id, user_id, session_id)
        tenant = db.get(Tenant, tenant_id)
        service = db.scalar(select(Service.id).where(Service.id == lane.service_id,
                                                   Service.tenant_id == tenant_id, Service.active))
        now = datetime.now(UTC)
        if tenant is None or service is None:
            raise hidden()
        zone = ZoneInfo(tenant.timezone)
        if lane.status not in CURRENT or lane.business_date != now.astimezone(zone).date():
            raise ApiError(409, "DISPLAY_CLOSED", "Use an open or paused queue for today.")
        end = datetime.combine(lane.business_date + timedelta(days=1), time.min, zone)
        expires = min(now + timedelta(hours=8), end)
        secret = secrets.token_urlsafe(32)
        row = db.get(WaitingRoomGrant, (tenant_id, session_id))
        if row is None:
            row = WaitingRoomGrant(tenant_id=tenant_id, session_id=session_id, key_digest=key_digest(secret),
                                   expires_at=expires)
            db.add(row)
        else:
            row.key_digest, row.expires_at, row.revoked_at = key_digest(secret), expires, None
        audit(db, tenant_id, user_id, "waiting_room_enabled", lane.id, {})
        out = DisplayStarted(enabled=True, expires_at=expires.astimezone(UTC), stations=staff_labels(db, lane), display_key=secret)
        no_store(response)
        db.commit()
        return out

    @app.delete("/api/v1/queue/sessions/{session_id}/display", responses=SERVICE_ERRORS)
    def stop_display(session_id: UUID, user_id: Principal, db: Database, tenant_id: TenantSelector,
                     response: Response) -> DisplayState:
        lane = manage(db, tenant_id, user_id, session_id)
        grant = db.get(WaitingRoomGrant, (tenant_id, session_id))
        if grant is not None and grant.revoked_at is None:
            grant.revoked_at = datetime.now(UTC)
            audit(db, tenant_id, user_id, "waiting_room_revoked", lane.id, {})
        out = view(db, lane, grant)
        no_store(response)
        db.commit()
        return out

    @app.get("/api/v1/waiting-room", responses=SERVICE_ERRORS)
    def waiting_room(db: Database, response: Response,
                     authorization: Annotated[str | None, Header()] = None) -> DisplayView:
        match = KEY_PATTERN.fullmatch(authorization or "")
        if match is None:
            raise hidden()
        # Authorize and project in one statement; avoid reading any user,
        # professional, service label, or appointment columns into memory.
        gate = select(LiveQueueSession.id.label("lane"), LiveQueueSession.tenant_id.label("tenant"),
                      LiveQueueSession.service_id.label("service")).join(WaitingRoomGrant,
            (WaitingRoomGrant.tenant_id == LiveQueueSession.tenant_id)
            & (WaitingRoomGrant.session_id == LiveQueueSession.id)
        ).join(Tenant, (Tenant.id == LiveQueueSession.tenant_id) & (Tenant.status == "active")
        ).join(Service, (Service.id == LiveQueueSession.service_id) & (Service.tenant_id == LiveQueueSession.tenant_id)
            & Service.active
        ).where(WaitingRoomGrant.key_digest == key_digest(match[1]), WaitingRoomGrant.revoked_at.is_(None),
                WaitingRoomGrant.expires_at > datetime.now(UTC), LiveQueueSession.status.in_(CURRENT)).cte("display")
        counters = select(ServiceCounter.id.label("id"), func.row_number().over(
            order_by=(ServiceCounter.created_at, ServiceCounter.id)).label("ordinal")).join(gate,
            (gate.c.tenant == ServiceCounter.tenant_id) & (gate.c.service == ServiceCounter.service_id)
        ).subquery()
        visible = select(ScheduleBooking.token_number.label("number"), ScheduleBooking.status.label("status"),
                         counters.c.ordinal, ScheduleBooking.call_repeated, ScheduleBooking.call_held).join(LiveQueueToken,
            (LiveQueueToken.id == ScheduleBooking.live_queue_token_id)
            & (LiveQueueToken.tenant_id == ScheduleBooking.tenant_id)
        ).join(gate, (gate.c.tenant == LiveQueueToken.tenant_id) & (gate.c.lane == LiveQueueToken.session_id)
        ).join(counters, counters.c.id == ScheduleBooking.counter_id).where(
            ScheduleBooking.status.in_(("checked_in", "serving")), LiveQueueToken.status == "called"
        ).order_by(counters.c.ordinal).limit(100).subquery()
        rows = list(db.execute(select(visible.c.number, visible.c.status, visible.c.ordinal,
                                      visible.c.call_repeated, visible.c.call_held).select_from(
            gate.outerjoin(visible, true())).order_by(visible.c.ordinal)))
        if not rows:
            raise hidden()
        no_store(response)
        return DisplayView(tokens=[AnnouncedToken(token_number=row.number, counter=f"Counter {row.ordinal}",
                    state=("Serving" if row.status == "serving" else "On hold" if row.call_held else
                           "Called again" if row.call_repeated else "Called")) for row in rows if row.number is not None])
