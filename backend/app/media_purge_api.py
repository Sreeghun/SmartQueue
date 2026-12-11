"""Explicit test-only byte deletion; audit, review and storage charges are retained."""

import os
import re
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path
from threading import BoundedSemaphore
from typing import Literal
from uuid import UUID

from fastapi import FastAPI, Response
from pydantic import field_validator
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from .media_intake_api import ReservedQuota
from .media_processing import MAX_PREVIEW_BYTES, _plain_file
from .media_quarantine import MAX_BYTES, MediaQuarantine, QuarantineError
from .models import BusinessMedia, BusinessMediaProcessing, BusinessTestMediaPurge
from .schemas import ApiSchema, UtcTimestamp
from .staff_api import audit


class Confirmation(ApiSchema):
    confirmed: Literal[True]

    @field_validator("confirmed", mode="before")
    @classmethod
    def explicit_confirmation(cls, value: object) -> object:
        if value is not True:
            raise ValueError("Explicit confirmation is required.")
        return value


class PurgeStatus(ApiSchema):
    status: Literal["ready", "pending", "complete"]
    completed_at: UtcTimestamp | None


class PurgeView(ApiSchema):
    media_id: UUID
    completed_at: UtcTimestamp


@dataclass(frozen=True)
class Target:
    name: str
    length: int
    digest: str | None
    ceiling: int


@contextmanager
def _anchor(variable: str) -> Iterator[tuple[int, str]]:
    store = MediaQuarantine(Path(os.environ.get(variable, "")), ReservedQuota(1), max_bytes=1)
    directory = store._open_directory()
    if directory is None:
        raise QuarantineError("Anchored removal is unavailable.")
    try:
        stat = os.fstat(directory)
        yield directory, f"{stat.st_dev}:{stat.st_ino}"
        store._assert_root()
    finally:
        os.close(directory)


def _snapshot(directory: int, target: Target, *, retry: bool) -> os.stat_result | None:
    if re.fullmatch(r"[a-f0-9]{48}", target.name) is None:
        raise QuarantineError("Invalid private object identifier.")
    # Both flags are required. Never fall back to an unprotected open.
    nofollow = getattr(os, "O_NOFOLLOW", 0)
    nonblock = getattr(os, "O_NONBLOCK", 0)
    if not nofollow or not nonblock:
        raise QuarantineError("Safe private file open is unavailable.")
    flags = os.O_RDONLY | nofollow | nonblock
    try:
        before = os.stat(target.name, dir_fd=directory, follow_symlinks=False)
    except FileNotFoundError:
        if retry or target.digest is None:
            return None
        raise QuarantineError("Private bytes missing before purge intent.") from None
    if (not _plain_file(before) or target.digest is None or not 0 < target.length <= target.ceiling
            or before.st_size != target.length):
        raise QuarantineError("Private file does not match the recorded object.")
    with os.fdopen(os.open(target.name, flags, dir_fd=directory), "rb") as source:
        opened = os.fstat(source.fileno())
        if not _plain_file(opened) or not os.path.samestat(before, opened):
            raise QuarantineError("Private file changed during purge.")
        data = source.read(target.length + 1)
        after = os.fstat(source.fileno())
        if (len(data) != target.length or sha256(data).hexdigest() != target.digest
                or opened.st_ctime_ns != after.st_ctime_ns or opened.st_mtime_ns != after.st_mtime_ns):
            raise QuarantineError("Private file digest changed.")
    return after


def _remove(directory: int, target: Target, snapshot: os.stat_result | None) -> None:
    if snapshot is not None:
        current = os.stat(target.name, dir_fd=directory, follow_symlinks=False)
        if not _plain_file(current) or not os.path.samestat(snapshot, current) or snapshot.st_ctime_ns != current.st_ctime_ns:
            raise QuarantineError("Private file changed before deletion.")
        os.unlink(target.name, dir_fd=directory)
    # Required even after an earlier process deleted the file.
    os.fsync(directory)


def install_test_purge_route(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, TenantSelector, service_role

    limit = BoundedSemaphore(2)

    def prepare(db: Session, tenant: UUID, user: UUID, media_id: UUID) -> tuple[Target, Target | None]:
        if service_role(db, tenant, user, lock=True) != "owner":
            raise ApiError(403, "PERMISSION_DENIED", "Only a business owner can purge test photos.")
        row = db.scalar(select(BusinessMedia).where(
            BusinessMedia.id == media_id, BusinessMedia.tenant_id == tenant,
        ).with_for_update())
        if row is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if row.status != "withdrawn" or not row.source_sha256:
            raise ApiError(409, "MEDIA_PURGE_CONFLICT", "Withdraw the photo before purging it.")
        receipt = db.scalar(select(BusinessMediaProcessing).where(
            BusinessMediaProcessing.tenant_id == tenant, BusinessMediaProcessing.media_id == media_id,
        ).with_for_update())
        if receipt and receipt.state == "processing":
            raise ApiError(409, "MEDIA_PURGE_CONFLICT", "Wait for private processing to finish before purging.")
        original = Target(row.object_id, row.byte_count, row.source_sha256, MAX_BYTES)
        output = Target(
            receipt.artifact_object_id, receipt.charged_bytes, receipt.artifact_sha256, MAX_PREVIEW_BYTES,
        ) if receipt else None
        return original, output

    def guard(db: Session) -> None:
        bind = db.get_bind()
        if (os.name != "posix" or os.environ.get("SMARTQUEUE_ENV") != "test"
                or os.environ.get("SMARTQUEUE_ENABLE_TEST_MEDIA_PURGE") != "true"
                or not isinstance(bind, Engine) or bind.url.drivername != "postgresql+psycopg"
                or bind.url.host != "127.0.0.1" or bind.url.database != "smartqueue_test" or bind.url.query):
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    @app.get("/api/v1/business-media/{media_id}/test-purge", include_in_schema=False)
    def status(media_id: UUID, response: Response, user_id: Principal, db: Database,
               tenant_id: TenantSelector) -> PurgeStatus:
        guard(db)
        if service_role(db, tenant_id, user_id) != "owner":
            raise ApiError(403, "PERMISSION_DENIED", "Only a business owner can view test purge status.")
        row = db.execute(select(BusinessMedia.status, BusinessMediaProcessing.state)
                         .outerjoin(BusinessMediaProcessing, (
                             (BusinessMediaProcessing.tenant_id == BusinessMedia.tenant_id)
                             & (BusinessMediaProcessing.media_id == BusinessMedia.id)
                         )).where(
                             BusinessMedia.id == media_id, BusinessMedia.tenant_id == tenant_id,
                         )).one_or_none()
        if row is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if row.status != "withdrawn":
            raise ApiError(409, "MEDIA_PURGE_CONFLICT", "Withdraw the photo before purging it.")
        if row.state == "processing":
            raise ApiError(409, "MEDIA_PURGE_CONFLICT", "Wait for private processing to finish before purging.")
        receipt = db.get(BusinessTestMediaPurge, (tenant_id, media_id))
        response.headers["Cache-Control"] = "private, no-store"
        if receipt is None:
            return PurgeStatus(status="ready", completed_at=None)
        return PurgeStatus(status="complete" if receipt.completed_at else "pending", completed_at=receipt.completed_at)

    @app.post("/api/v1/business-media/{media_id}/test-purge", include_in_schema=False)
    def purge(media_id: UUID, payload: Confirmation, response: Response, user_id: Principal,
              db: Database, tenant_id: TenantSelector) -> PurgeView:
        guard(db)
        if not limit.acquire(blocking=False):
            raise ApiError(429, "MEDIA_PURGE_BUSY", "Private test storage is busy. Try again later.", 5)
        try:
            for validated_intent in (False, True):
                original, output = prepare(db, tenant_id, user_id, media_id)
                receipt = db.get(BusinessTestMediaPurge, (tenant_id, media_id))
                if receipt is not None and receipt.completed_at is not None:
                    response.headers["Cache-Control"] = "private, no-store"
                    return PurgeView(media_id=media_id, completed_at=receipt.completed_at)
                with ExitStack() as stack:
                    source_fd, source_id = stack.enter_context(_anchor("SMARTQUEUE_MEDIA_QUARANTINE_DIR"))
                    output_fd, output_id = stack.enter_context(_anchor("SMARTQUEUE_MEDIA_PRIVATE_OUTPUT_DIR"))
                    if source_id == output_id:
                        raise QuarantineError("Private source and derivative roots must differ.")
                    if receipt is not None and (receipt.source_root, receipt.output_root) != (source_id, output_id):
                        raise QuarantineError("Private storage changed since purge began.")
                    source = _snapshot(source_fd, original, retry=receipt is not None)
                    derivative = _snapshot(output_fd, output, retry=receipt is not None) if output else None
                    if receipt is None:
                        if validated_intent:
                            raise QuarantineError("Purge intent no longer exists.")
                        db.add(BusinessTestMediaPurge(tenant_id=tenant_id, media_id=media_id,
                                                    source_root=source_id, output_root=output_id))
                        audit(db, tenant_id, user_id, "test_business_media_purge_requested", media_id, {})
                    else:
                        if output:
                            _remove(output_fd, output, derivative)
                        _remove(source_fd, original, source)
                        done = datetime.now(UTC)
                        receipt.completed_at = done
                        audit(db, tenant_id, user_id, "test_business_media_purged", media_id, {})
                db.commit()
                if receipt is not None:
                    response.headers["Cache-Control"] = "private, no-store"
                    return PurgeView(media_id=media_id, completed_at=done)
            raise QuarantineError("Purge did not finish.")
        except (OSError, QuarantineError):
            db.rollback()
            raise ApiError(503, "MEDIA_PURGE_UNAVAILABLE", "Purge could not be verified. Private review records remain.") from None
        finally:
            limit.release()
