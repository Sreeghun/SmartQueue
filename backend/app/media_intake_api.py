"""Explicitly enabled, tenant-private business photo intake; never serves bytes."""
import asyncio
import hmac
import os
import re
import secrets
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from io import BytesIO
from math import ceil
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, Request, Response
from pydantic import ConfigDict
from sqlalchemy import Engine, delete, func, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from .media_processing import PNG_SIGNATURE
from .media_quarantine import MAX_BYTES, MediaQuarantine, QuarantineError, QuotaReservation
from .models import BusinessMedia, BusinessMediaRate
from .schemas import ApiSchema, Error, UtcTimestamp
from .staff_api import audit

MediaType = Literal["image/jpeg", "image/png"]
Purpose = Literal["cover", "gallery"]
MAX_TENANT_ITEMS = 20
MAX_TENANT_BYTES = 40 * 1024 * 1024
MAX_TOTAL_ITEMS = 4096
MAX_TOTAL_BYTES = 512 * 1024 * 1024
MAX_ATTEMPTS = 12
_READ_TIMEOUT = 12
_RATE_WINDOW = timedelta(hours=1)
_IDENTITY_LOCK = sha256(b"winterfell:business-media-intake:global-cap:v1").hexdigest()
_JPEG_SIGNATURE = b"\xff\xd8\xff"


class MediaIntakeView(ApiSchema):
    id: UUID
    purpose: Purpose
    content_type: MediaType
    byte_count: int
    status: Literal["receiving", "quarantined", "withdrawn"]
    created_at: UtcTimestamp
    received_at: UtcTimestamp | None
    model_config = ConfigDict(extra="forbid", from_attributes=True)


class WithdrawPhoto(ApiSchema):
    confirmed: Literal[True]


@dataclass(frozen=True)
class Reservation:
    id: UUID
    path: Path


@dataclass(frozen=True)
class ReservedQuota:
    """Backed by the already committed, authoritative receiving record."""

    amount: int

    def commit(self, actual_bytes: int) -> None:
        if actual_bytes != self.amount:
            raise QuarantineError("The verified upload length changed.")

    @contextmanager
    def reserve(self, upper_bound: int) -> Iterator[QuotaReservation]:
        if upper_bound != self.amount:
            raise QuarantineError("The upload reservation does not match.")
        yield self


def install_media_intake_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, advisory_lock, service_role

    in_flight = asyncio.BoundedSemaphore(4)

    def authorized(db: Session, tenant_id: UUID, user_id: UUID, *, lock: bool = False) -> None:
        if service_role(db, tenant_id, user_id, lock=lock) not in {"owner", "manager"}:
            raise ApiError(403, "PERMISSION_DENIED", "Only owners and managers may manage business photos.")

    def unavailable() -> ApiError:
        return ApiError(503, "MEDIA_INTAKE_UNAVAILABLE", "Private business photo intake is not available.")

    def configured_path(length: int) -> Path:
        value = os.environ.get("SMARTQUEUE_MEDIA_QUARANTINE_DIR", "")
        if os.environ.get("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_INTAKE") != "true" or not value:
            raise unavailable()
        location = Path(value)
        try:
            MediaQuarantine(location, ReservedQuota(length), max_bytes=length)
        except (OSError, QuarantineError):
            raise unavailable() from None
        return location

    def reserve(
        engine: Engine, tenant: UUID, actor: UUID, content_type: MediaType, purpose: Purpose, length: int,
    ) -> Reservation:
        with Session(engine) as db:
            # Role and counters are serialized tenant-first. Do not hold a transaction during network I/O.
            authorized(db, tenant, actor, lock=True)
            location = configured_path(length)
            now = datetime.now(UTC)
            rate = db.get(BusinessMediaRate, tenant)
            if rate is not None and now < rate.window_started_at + _RATE_WINDOW and rate.attempts >= MAX_ATTEMPTS:
                seconds = max(1, ceil((rate.window_started_at + _RATE_WINDOW - now).total_seconds()))
                raise ApiError(429, "MEDIA_INTAKE_THROTTLED", "Photo upload limit reached. Try later.", seconds)
            advisory_lock(db, [_IDENTITY_LOCK])
            totals = select(func.count(BusinessMedia.id), func.coalesce(func.sum(BusinessMedia.byte_count), 0))
            count, used = db.execute(totals.where(BusinessMedia.tenant_id == tenant)).one()
            if count >= MAX_TENANT_ITEMS or used + length > MAX_TENANT_BYTES:
                raise ApiError(409, "MEDIA_QUOTA_EXCEEDED", "Your private photo storage limit has been reached.")
            count, used = db.execute(totals).one()
            if count >= MAX_TOTAL_ITEMS or used + length > MAX_TOTAL_BYTES:
                raise unavailable()
            if rate is None:
                db.add(BusinessMediaRate(tenant_id=tenant, window_started_at=now, attempts=1))
            elif now >= rate.window_started_at + _RATE_WINDOW:
                rate.window_started_at = now
                rate.attempts = 1
            else:
                rate.attempts += 1

            media_id = uuid4()
            db.add(BusinessMedia(id=media_id, tenant_id=tenant, uploaded_by=actor, content_type=content_type,
                                 purpose=purpose, object_id=secrets.token_hex(24),
                                 byte_count=length, status="receiving"))
            db.commit()
            return Reservation(media_id, location)

    def release_unstaged(engine: Engine, tenant: UUID, actor: UUID, reservation: Reservation) -> None:
        with Session(engine) as db:
            db.execute(delete(BusinessMedia).where(
                BusinessMedia.tenant_id == tenant, BusinessMedia.uploaded_by == actor,
                BusinessMedia.id == reservation.id, BusinessMedia.status == "receiving",
            ))
            db.commit()

    def finish(
        engine: Engine, tenant: UUID, actor: UUID, reservation: Reservation, payload: bytes,
    ) -> MediaIntakeView:
        with Session(engine) as db:
            try:
                authorized(db, tenant, actor, lock=True)
            except ApiError:
                # No file operation has happened; discard only this request's unused reservation.
                db.rollback()
                release_unstaged(engine, tenant, actor, reservation)
                raise
            row = db.scalar(select(BusinessMedia).where(
                BusinessMedia.tenant_id == tenant, BusinessMedia.uploaded_by == actor,
                BusinessMedia.id == reservation.id, BusinessMedia.status == "receiving",
            ).with_for_update())
            if row is None or row.byte_count != len(payload):
                raise unavailable()
            try:
                store = MediaQuarantine(reservation.path, ReservedQuota(row.byte_count), max_bytes=row.byte_count)
                item = store.put(BytesIO(payload), object_id=row.object_id)
            except (OSError, QuarantineError):
                # Keep the reservation conservatively charged after any uncertain filesystem outcome.
                # Operators reconcile receiving records; nothing in that state is processed or served.
                raise unavailable() from None
            if not hmac.compare_digest(item.object_id, row.object_id) or item.byte_count != row.byte_count:
                raise unavailable()
            row.source_sha256 = sha256(payload).hexdigest()
            row.status = "quarantined"
            row.received_at = datetime.now(UTC)
            audit(db, tenant, actor, "business_media_quarantined", row.id,
                  {"purpose": row.purpose, "content_type": row.content_type, "byte_count": row.byte_count})
            result = MediaIntakeView.model_validate(row)
            db.commit()
            return result

    @app.post(
        "/api/v1/business-media", status_code=201,
        responses=SERVICE_ERRORS | {408: {"model": Error}, 411: {"model": Error}, 413: {"model": Error},
                                   415: {"model": Error}},
        openapi_extra={"requestBody": {"required": True, "content": {
            "image/jpeg": {"schema": {"type": "string", "format": "binary"}},
            "image/png": {"schema": {"type": "string", "format": "binary"}},
        }}},
    )
    async def intake(request: Request, user_id: Principal, tenant_id: TenantSelector,
                     purpose: Purpose = "gallery") -> MediaIntakeView:
        lengths = request.headers.getlist("content-length")
        if len(lengths) != 1 or re.fullmatch(r"[0-9]{1,10}", lengths[0]) is None:
            raise ApiError(411, "MEDIA_LENGTH_REQUIRED", "Supply one valid Content-Length header.")
        length = int(lengths[0])
        if not 0 < length <= MAX_BYTES:
            raise ApiError(413, "MEDIA_SIZE_NOT_ALLOWED", "Business photos are limited to 2 MiB.")
        kinds = request.headers.getlist("content-type")
        content_type: MediaType
        if kinds == ["image/jpeg"]:
            content_type = "image/jpeg"
        elif kinds == ["image/png"]:
            content_type = "image/png"
        else:
            raise ApiError(415, "MEDIA_TYPE_NOT_ALLOWED", "Send a raw JPEG or PNG request body.")
        if (request.headers.getlist("content-encoding") not in ([], ["identity"])
                or request.headers.getlist("transfer-encoding")):
            raise ApiError(415, "MEDIA_ENCODING_NOT_ALLOWED", "Send the unencoded image bytes.")
        if in_flight.locked():
            raise ApiError(429, "MEDIA_INTAKE_BUSY", "Photo intake is busy. Try again shortly.", 5)
        async with in_flight:
            engine: Engine = request.app.state.engine
            reservation = await run_in_threadpool(reserve, engine, tenant_id, user_id, content_type, purpose, length)
            try:
                payload = bytearray()
                async with asyncio.timeout(_READ_TIMEOUT):
                    async for chunk in request.stream():
                        if len(payload) + len(chunk) > length:
                            raise ApiError(413, "MEDIA_LENGTH_MISMATCH", "Image bytes exceeded the declared length.")
                        payload.extend(chunk)
                if len(payload) != length:
                    raise ApiError(422, "MEDIA_LENGTH_MISMATCH", "Image bytes did not match the declared length.")
                signature = PNG_SIGNATURE if content_type == "image/png" else _JPEG_SIGNATURE
                if not payload.startswith(signature):
                    raise ApiError(415, "MEDIA_SIGNATURE_MISMATCH", "Image bytes did not match their declared type.")
            except (ApiError, ClientDisconnect, TimeoutError) as exc:
                await run_in_threadpool(release_unstaged, engine, tenant_id, user_id, reservation)
                if isinstance(exc, TimeoutError):
                    raise ApiError(408, "MEDIA_UPLOAD_TIMEOUT", "The photo upload took too long.") from None
                if isinstance(exc, ClientDisconnect):
                    raise ApiError(422, "MEDIA_UPLOAD_INCOMPLETE", "The photo upload was interrupted.") from None
                raise
            return await run_in_threadpool(finish, engine, tenant_id, user_id, reservation, bytes(payload))

    @app.get("/api/v1/business-media", responses=SERVICE_ERRORS)
    def list_intake(user_id: Principal, db: Database, tenant_id: TenantSelector) -> list[MediaIntakeView]:
        authorized(db, tenant_id, user_id)
        rows = db.scalars(select(BusinessMedia).where(BusinessMedia.tenant_id == tenant_id)
                          .order_by(BusinessMedia.created_at.desc(), BusinessMedia.id).limit(MAX_TENANT_ITEMS))
        return [MediaIntakeView.model_validate(row) for row in rows]

    @app.get("/api/v1/business-media/{media_id}", responses=SERVICE_ERRORS)
    def intake_status(media_id: UUID, user_id: Principal, db: Database, tenant_id: TenantSelector) -> MediaIntakeView:
        authorized(db, tenant_id, user_id)
        row = db.scalar(select(BusinessMedia).where(BusinessMedia.tenant_id == tenant_id, BusinessMedia.id == media_id))
        if row is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        return MediaIntakeView.model_validate(row)


    @app.post("/api/v1/business-media/{media_id}/withdraw", responses=SERVICE_ERRORS)
    def withdraw(media_id: UUID, payload: WithdrawPhoto, response: Response, user_id: Principal,
                 db: Database, tenant_id: TenantSelector) -> MediaIntakeView:
        bind = db.get_bind()
        if (os.environ.get("SMARTQUEUE_ENV") != "test"
                or os.environ.get("SMARTQUEUE_ENABLE_TEST_MEDIA_WITHDRAWAL") != "true"
                or not isinstance(bind, Engine) or bind.url.drivername != "postgresql+psycopg"
                or bind.url.host != "127.0.0.1" or bind.url.database != "smartqueue_test" or bind.url.query):
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if service_role(db, tenant_id, user_id, lock=True) != "owner":
            raise ApiError(403, "PERMISSION_DENIED", "Only the owner may withdraw a business photo.")
        row = db.scalar(select(BusinessMedia).where(
            BusinessMedia.tenant_id == tenant_id, BusinessMedia.id == media_id,
        ).with_for_update())
        if row is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if row.status == "receiving":
            raise ApiError(409, "MEDIA_UPLOAD_IN_PROGRESS", "Wait for the upload to finish before withdrawing.")
        if row.status == "quarantined":
            row.status = "withdrawn"
            audit(db, tenant_id, user_id, "business_media_withdrawn", media_id, {"purpose": row.purpose})
        result = MediaIntakeView.model_validate(row)
        db.commit()
        response.headers["Cache-Control"] = "private, no-store"
        return result
