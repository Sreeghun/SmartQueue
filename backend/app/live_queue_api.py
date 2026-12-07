"""Manager-controlled service queue sessions, independent of appointment mutations."""
from datetime import UTC, date, datetime
from typing import Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import FastAPI
from pydantic import Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import LiveQueueSession, Service, Tenant
from .schemas import ApiSchema
from .staff_api import audit

ACTIVE_STATES = ("open", "paused")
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
        service = db.scalar(select(Service.id).where(Service.id == payload.service_id,
            Service.tenant_id == tenant_id, Service.active))
        if tenant is None or service is None:
            raise unavailable()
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
        if status == "open" and db.scalar(select(Service.id).where(
                Service.id == row.service_id, Service.tenant_id == tenant_id, Service.active)) is None:
            raise unavailable()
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
