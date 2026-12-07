"""Tenant-staff change feed backed by committed PostgreSQL reservation events."""

import asyncio
import hashlib
import hmac
import os
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import FastAPI, Query, Request, WebSocket, WebSocketDisconnect
from pydantic import Field, ValidationError
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from .models import Membership, ScheduleEvent, Tenant
from .schemas import ApiSchema

PAGE_SIZE = 100
MAX_SOCKETS = 32
POLL_SECONDS = 1
CURSOR_LENGTH = 84
STAFF_ROLES = ("owner", "manager", "receptionist")


class ReservationEvent(ApiSchema):
    event_id: UUID
    booking_id: UUID
    action: str
    version: int
    occurred_at: datetime


class EventPage(ApiSchema):
    events: list[ReservationEvent]
    cursor: str
    has_more: bool


class Subscribe(ApiSchema):
    type: Literal["subscribe"]
    access_token: str = Field(min_length=43, max_length=43, repr=False)
    tenant_id: UUID
    cursor: str | None = Field(default=None, max_length=CURSOR_LENGTH)


def encode_cursor(secret: bytes, tenant_id: UUID, user_id: UUID, sequence: int) -> str:
    scope = f"schedule-events:{tenant_id}:{user_id}:{sequence}".encode()
    return f"{sequence}.{hmac.new(secret, scope, hashlib.sha256).hexdigest()}"


def decode_cursor(secret: bytes, tenant_id: UUID, user_id: UUID, cursor: str | None) -> int:
    if cursor is None:
        return 0
    number, _, _ = cursor.partition(".")
    if not (1 <= len(number) <= 19 and number.isascii() and number.isdecimal()):
        raise ValueError("Invalid event cursor")
    sequence = int(number)
    if sequence > 2**63 - 1 or not hmac.compare_digest(
        encode_cursor(secret, tenant_id, user_id, sequence), cursor
    ):
        raise ValueError("Invalid event cursor")
    return sequence


def read_events(db: Session, secret: bytes, tenant_id: UUID, user_id: UUID,
                cursor: str | None) -> EventPage:
    from .main import ApiError

    membership = select(Membership.tenant_id).join(Tenant, Tenant.id == Membership.tenant_id).where(
        Membership.tenant_id == tenant_id, Membership.user_id == user_id,
        Membership.status == "active", Tenant.status == "active", Membership.role.in_(STAFF_ROLES),
    )
    if db.scalar(membership) is None:
        raise ApiError(404, "TENANT_NOT_FOUND", "Business not found.")
    try:
        sequence = decode_cursor(secret, tenant_id, user_id, cursor)
    except ValueError as exc:
        raise ApiError(422, "INVALID_EVENT_CURSOR", "Event cursor is invalid. Request a fresh snapshot.") from exc
    rows = db.scalars(select(ScheduleEvent).where(
        ScheduleEvent.tenant_id == tenant_id, ScheduleEvent.sequence > sequence, membership.exists(),
    ).order_by(ScheduleEvent.sequence).limit(PAGE_SIZE + 1)).all()
    page = rows[:PAGE_SIZE]
    if page:
        sequence = page[-1].sequence
    return EventPage(
        events=[
            ReservationEvent(
                event_id=row.id, booking_id=row.booking_id, action=row.action, version=row.version,
                occurred_at=row.created_at.astimezone(UTC),
            )
            for row in page
        ],
        cursor=encode_cursor(secret, tenant_id, user_id, sequence),
        has_more=len(rows) > PAGE_SIZE,
    )


def install_schedule_event_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, session_user

    slots = asyncio.Semaphore(MAX_SOCKETS)

    @app.get("/api/v1/schedule/events", responses=SERVICE_ERRORS)
    def events(request: Request, db: Database, user_id: Principal, tenant_id: TenantSelector,
               cursor: Annotated[str | None, Query(max_length=CURSOR_LENGTH)] = None) -> EventPage:
        return read_events(db, request.app.state.secret, tenant_id, user_id, cursor)

    def fetch(socket: WebSocket, subscription: Subscribe, cursor: str | None) -> EventPage:
        with Session(socket.app.state.engine) as db:
            secret = socket.app.state.secret
            user_id = session_user(db, secret, subscription.access_token)
            if user_id is None:
                raise ApiError(401, "INVALID_SESSION", "Authentication is required.")
            return read_events(db, secret, subscription.tenant_id, user_id, cursor)

    @app.websocket("/api/v1/schedule/events/ws")
    async def event_socket(socket: WebSocket) -> None:
        allowed_origins = {origin.strip() for origin in os.getenv("SMARTQUEUE_WEB_ORIGINS", "").split(",")}
        origin = socket.headers.get("origin")
        if origin is not None and (not origin or origin not in allowed_origins):
            await socket.close(code=1008)
            return
        if slots.locked():
            await socket.close(code=1013)
            return
        async with slots:
            await socket.accept()
            try:
                frame = await asyncio.wait_for(socket.receive(), timeout=5)
                if frame["type"] == "websocket.disconnect":
                    return
                payload = frame.get("text")
                if not payload or len(payload) > 1024:
                    await socket.close(code=1008)
                    return
                subscription = Subscribe.model_validate_json(payload)
                cursor = subscription.cursor
                while True:
                    page = await asyncio.to_thread(fetch, socket, subscription, cursor)
                    if page.events or cursor != page.cursor:
                        await socket.send_json(page.model_dump(mode="json"))
                    cursor = page.cursor
                    if page.has_more:
                        continue
                    try:
                        frame = await asyncio.wait_for(socket.receive(), timeout=POLL_SECONDS)
                    except TimeoutError:
                        continue
                    if frame["type"] != "websocket.disconnect":
                        await socket.close(code=1008)
                    return
            except WebSocketDisconnect:
                return
            except ApiError as exc:
                if exc.code == "INVALID_EVENT_CURSOR":
                    await socket.send_json({"type": "resnapshot_required"})
                await socket.close(code=1008)
            except (ValidationError, TimeoutError):
                await socket.close(code=1008)
            except SQLAlchemyError:
                await socket.close(code=1013)
