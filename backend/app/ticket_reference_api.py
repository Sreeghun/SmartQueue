"""Read-only, day-bounded references for anonymous walk-in tickets."""
import base64
import hashlib
import hmac
import re
from datetime import UTC, date, datetime
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import FastAPI, Header, Request
from sqlalchemy import and_, select

from .live_queue_api import ACTIVE_STATES
from .models import LiveQueueSession, LiveQueueToken, ScheduleBooking, Service, Tenant
from .schemas import ApiSchema

PATTERN = re.compile(r"Ticket ([A-Za-z0-9_-]{43})")
TicketStatus = Literal["waiting", "called", "held", "serving", "completed", "skipped", "cancelled"]


class AttendeeReference(ApiSchema):
    reference: str


class AttendeeStatus(ApiSchema):
    token_number: int
    business_date: date
    status: TicketStatus


def _reference(secret: bytes, token: LiveQueueToken) -> str:
    # A distinct HMAC domain means a database read cannot recover a printed reference.
    payload = b"winterfell:attendee-ticket:v1:" + token.tenant_id.bytes + token.session_id.bytes + token.id.bytes
    return base64.urlsafe_b64encode(hmac.digest(secret, payload, "sha256")).decode("ascii").rstrip("=")


def _lookup_digest(reference: str) -> str:
    return hashlib.sha256(reference.encode("ascii")).hexdigest()


def ensure_ticket_reference(secret: bytes, token: LiveQueueToken) -> str:
    """Call only while holding the tenant lock; caller commits enrollment with issuance."""
    reference = _reference(secret, token)
    token.ticket_reference_digest = _lookup_digest(reference)
    return reference


def _active_today(lane: LiveQueueSession, timezone: str) -> bool:
    return lane.status in ACTIVE_STATES and lane.business_date == datetime.now(UTC).astimezone(
        ZoneInfo(timezone)).date()


def _state(token: LiveQueueToken, booking_status: str | None, call_held: bool | None) -> TicketStatus:
    if token.status == "waiting":
        return "waiting"
    if token.status == "skipped":
        return "skipped"
    if token.status == "cancelled":
        return "cancelled"
    # Only the anonymous token's dispatch row is read, never customer details.
    if booking_status == "checked_in" and call_held:
        return "held"
    if booking_status == "serving":
        return "serving"
    if booking_status == "completed":
        return "completed"
    if booking_status in {"skipped", "no_show"}:
        return "skipped"
    if booking_status == "cancelled":
        return "cancelled"
    return "called"


def install_ticket_reference_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    def unavailable() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Ticket unavailable.")

    @app.post("/api/v1/queue/sessions/{session_id}/tokens/{token_id}/reference", responses=SERVICE_ERRORS)
    def staff_reference(session_id: UUID, token_id: UUID, request: Request, user_id: Principal,
                        db: Database, tenant_id: TenantSelector) -> AttendeeReference:
        if service_role(db, tenant_id, user_id, lock=True) not in {"owner", "manager", "receptionist"}:
            raise ApiError(403, "PERMISSION_DENIED", "This queue action requires authorized staff.")
        lane = db.scalar(select(LiveQueueSession).where(
            LiveQueueSession.id == session_id, LiveQueueSession.tenant_id == tenant_id))
        tenant = db.get(Tenant, tenant_id)
        token = db.scalar(select(LiveQueueToken).where(
            LiveQueueToken.tenant_id == tenant_id, LiveQueueToken.session_id == session_id,
            LiveQueueToken.id == token_id))
        if lane is None or tenant is None or token is None or not _active_today(lane, tenant.timezone):
            raise unavailable()
        if db.scalar(select(Service.id).where(Service.id == lane.service_id, Service.tenant_id == tenant_id,
                                               Service.active)) is None:
            raise unavailable()
        result = AttendeeReference(reference=ensure_ticket_reference(request.app.state.secret, token))
        db.commit()
        return result

    @app.get("/api/v1/ticket-status", responses=SERVICE_ERRORS)
    def ticket_status(request: Request, db: Database,
                      authorization: Annotated[str | None, Header()] = None) -> AttendeeStatus:
        match = PATTERN.fullmatch(authorization or "")
        if match is None:
            raise unavailable()
        result = db.execute(select(LiveQueueToken, LiveQueueSession, Tenant.timezone, ScheduleBooking.status,
                                   ScheduleBooking.call_held)
            .join(LiveQueueSession, and_(LiveQueueSession.tenant_id == LiveQueueToken.tenant_id,
                                         LiveQueueSession.id == LiveQueueToken.session_id))
            .join(Tenant, Tenant.id == LiveQueueSession.tenant_id)
            .join(Service, and_(Service.id == LiveQueueSession.service_id,
                                Service.tenant_id == LiveQueueSession.tenant_id))
            .outerjoin(ScheduleBooking, and_(ScheduleBooking.tenant_id == LiveQueueToken.tenant_id,
                                              ScheduleBooking.live_queue_token_id == LiveQueueToken.id))
            .where(LiveQueueToken.ticket_reference_digest == _lookup_digest(match[1]),
                   Tenant.status == "active", Service.active,
                   LiveQueueSession.status.in_(ACTIVE_STATES))).one_or_none()
        if result is None:
            raise unavailable()
        token, lane, timezone, booking_status, call_held = result
        # Rotation of the server secret invalidates old references without retaining keys.
        if not _active_today(lane, timezone) or not hmac.compare_digest(
            match[1], _reference(request.app.state.secret, token)
        ):
            raise unavailable()
        return AttendeeStatus(token_number=token.token_number, business_date=lane.business_date,
                              status=_state(token, booking_status, call_held))
