"""Opt-in, staff-only review of sanitized business media; no public serving."""
import hmac
import os
import struct
import zlib
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path
from threading import BoundedSemaphore
from typing import Annotated, Literal, cast
from uuid import UUID

from fastapi import FastAPI, Request, Response
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .media_processing import MAX_AXIS, MAX_PIXELS, MAX_PREVIEW_BYTES, PNG_SIGNATURE, ProcessingError, _read_private
from .media_quarantine import MediaQuarantine, QuarantinedMedia, QuarantineError
from .media_worker import NoWrites, PrivatePngStore
from .models import BusinessMedia, BusinessMediaProcessing, BusinessMediaReview
from .schemas import ApiSchema, Error
from .staff_api import audit

Decision = Literal["approve", "reject", "revoke"]
ReviewStatus = Literal["pending", "approved", "rejected", "revoked"]
ProcessingStatus = Literal["queued", "processing", "ready", "rejected", "failed"]
_HEADERS = {
    "Cache-Control": "private, no-store, max-age=0",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Vary": "Authorization, X-Tenant-ID",
}


class MediaReviewRequest(ApiSchema):
    decision: Decision
    expected_revision: Annotated[int, Field(strict=True, ge=0, le=2)]
    preview_token: Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")] | None = None


class MediaReviewView(ApiSchema):
    id: UUID
    processing: ProcessingStatus
    review: ReviewStatus
    revision: int
    reviewed_at: datetime | None


def _valid_worker_png(data: bytes) -> bool:
    # The trusted worker emits exactly these chunks. Do not decode upload data in the API process.
    if not data.startswith(PNG_SIGNATURE):
        return False
    view = memoryview(data)
    offset = len(PNG_SIGNATURE)
    for kind in (b"IHDR", b"IDAT", b"IEND"):
        if offset + 12 > len(data):
            return False
        length, marker = struct.unpack_from(">I4s", view, offset)
        end = offset + 8 + length
        if marker != kind or end + 4 > len(data):
            return False
        if zlib.crc32(view[offset + 4:end]) != struct.unpack_from(">I", view, end)[0]:
            return False
        if kind == b"IHDR":
            if length != 13:
                return False
            width, height = struct.unpack_from(">II", view, offset + 8)
            if (not (1 <= width <= MAX_AXIS and 1 <= height <= MAX_AXIS)
                    or width * height > MAX_PIXELS or view[offset + 16:end] != b"\x08\x06\x00\x00\x00"):
                return False
        elif kind == b"IDAT" and length == 0:
            return False
        elif kind == b"IEND" and length != 0:
            return False
        offset = end + 4
    return offset == len(data)


def _verified_derivative(row: BusinessMediaProcessing) -> bytes:
    incoming = Path(os.environ["SMARTQUEUE_MEDIA_QUARANTINE_DIR"])
    output = Path(os.environ["SMARTQUEUE_MEDIA_PRIVATE_OUTPUT_DIR"])
    raw = MediaQuarantine(incoming, NoWrites())
    store = PrivatePngStore(output, NoWrites())
    source_dir, output_dir = incoming.resolve(strict=True), output.resolve(strict=True)
    raw._assert_root()
    if (source_dir.is_relative_to(output_dir) or output_dir.is_relative_to(source_dir)
            or incoming.samefile(output)):
        raise ProcessingError("Private output must be separate from quarantine.")
    data = _read_private(store, QuarantinedMedia(row.artifact_object_id, "png", row.charged_bytes),
                         ceiling=MAX_PREVIEW_BYTES)
    if (row.artifact_sha256 is None or not hmac.compare_digest(sha256(data).hexdigest(), row.artifact_sha256)
            or not _valid_worker_png(data)):
        raise ProcessingError("The private derivative failed integrity checks.")
    return data


def install_private_media_review_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, digest, service_role

    bounded_reads = BoundedSemaphore(4)
    path = "/api/v1/business-media/{media_id}"
    errors = SERVICE_ERRORS | {409: {"model": Error}, 429: {"model": Error}, 503: {"model": Error}}

    def current(
        db: Session, tenant: UUID, actor: UUID, media_id: UUID,
    ) -> tuple[BusinessMediaProcessing | None, BusinessMediaReview | None]:
        if (os.environ.get("SMARTQUEUE_ENV") not in {"development", "test"}
                or os.environ.get("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_REVIEW") != "true"):
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if service_role(db, tenant, actor, lock=True) not in {"owner", "manager"}:
            raise ApiError(403, "PERMISSION_DENIED", "Only owners and managers may review business photos.")
        if db.scalar(select(BusinessMedia.id).where(
            BusinessMedia.tenant_id == tenant, BusinessMedia.id == media_id,
            BusinessMedia.status == "quarantined",
        )) is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        receipt = db.scalar(select(BusinessMediaProcessing).where(
            BusinessMediaProcessing.tenant_id == tenant, BusinessMediaProcessing.media_id == media_id,
        ))
        latest = db.scalar(select(BusinessMediaReview).where(
            BusinessMediaReview.tenant_id == tenant, BusinessMediaReview.media_id == media_id,
        ).order_by(BusinessMediaReview.revision.desc()).limit(1))
        return receipt, latest

    def view(media_id: UUID, row: BusinessMediaProcessing | None,
             latest: BusinessMediaReview | None) -> MediaReviewView:
        statuses: dict[str, ReviewStatus] = {"approve": "approved", "reject": "rejected", "revoke": "revoked"}
        return MediaReviewView(id=media_id, processing=cast(ProcessingStatus, row.state) if row else "queued",
                               review=statuses[latest.decision] if latest else "pending",
                               revision=latest.revision if latest else 0,
                               reviewed_at=latest.reviewed_at if latest else None)

    def ready(row: BusinessMediaProcessing | None) -> BusinessMediaProcessing:
        if row is None or row.state != "ready" or row.artifact_sha256 is None:
            raise ApiError(409, "MEDIA_NOT_READY", "No verified photo is available for review.")
        return row

    def verified(row: BusinessMediaProcessing) -> bytes:
        if not bounded_reads.acquire(blocking=False):
            raise ApiError(429, "MEDIA_REVIEW_BUSY", "Photo review is busy. Try again shortly.", 5)
        try:
            return _verified_derivative(row)
        except (KeyError, OSError, ProcessingError, QuarantineError):
            raise ApiError(503, "MEDIA_PREVIEW_UNAVAILABLE", "The verified photo is unavailable.") from None
        finally:
            bounded_reads.release()

    def token(request: Request, row: BusinessMediaProcessing, actor: UUID) -> str:
        return digest(request, "business-media-preview:v1",
                      f"{row.tenant_id}:{row.media_id}:{row.claim_id}:{row.artifact_sha256}:{actor}")

    @app.get(f"{path}/review", responses=errors)
    def status(media_id: UUID, response: Response, user_id: Principal,
               db: Database, tenant_id: TenantSelector) -> MediaReviewView:
        row, latest = current(db, tenant_id, user_id, media_id)
        response.headers.update(_HEADERS)
        return view(media_id, row, latest)

    @app.get(f"{path}/preview", responses={
        **errors, 200: {"content": {"image/png": {"schema": {"type": "string", "format": "binary"}}}},
    }, response_class=Response)
    def preview(media_id: UUID, request: Request, user_id: Principal, db: Database,
                tenant_id: TenantSelector) -> Response:
        row, latest = current(db, tenant_id, user_id, media_id)
        if latest is not None and latest.decision in {"reject", "revoke"}:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        receipt = ready(row)
        data = verified(receipt)
        return Response(data, media_type="image/png", headers={
            **_HEADERS, "Content-Disposition": 'inline; filename="preview.png"',
            "X-Media-Preview-Token": token(request, receipt, user_id),
        })

    @app.post(f"{path}/review", responses=errors)
    def review(media_id: UUID, payload: MediaReviewRequest, request: Request, response: Response,
               user_id: Principal, db: Database, tenant_id: TenantSelector) -> MediaReviewView:
        row, latest = current(db, tenant_id, user_id, media_id)
        prior = latest.revision if latest else 0
        if payload.expected_revision != prior or not (
                (latest is None and payload.decision in {"approve", "reject"})
                or (latest is not None and latest.decision == "approve" and payload.decision == "revoke")):
            raise ApiError(409, "MEDIA_REVIEW_CONFLICT", "The photo review has changed or the decision is unavailable.")
        if payload.decision == "revoke" and latest is not None:
            # A damaged/missing derivative must never prevent revocation.
            claim_id, artifact_digest = latest.claim_id, latest.artifact_sha256
        else:
            receipt = ready(row)
            claim_id = receipt.claim_id
            assert receipt.artifact_sha256 is not None  # ready() verifies this above.
            artifact_digest = receipt.artifact_sha256
            if payload.decision == "approve":
                if not payload.preview_token or not hmac.compare_digest(
                    payload.preview_token, token(request, receipt, user_id),
                ):
                    raise ApiError(409, "MEDIA_PREVIEW_REQUIRED", "Preview the verified photo before approving it.")
                verified(receipt)
        entry = BusinessMediaReview(
            tenant_id=tenant_id, media_id=media_id, claim_id=claim_id, reviewed_by=user_id,
            artifact_sha256=artifact_digest, decision=payload.decision, revision=prior + 1,
            reviewed_at=datetime.now(UTC),
        )
        db.add(entry)
        audit(db, tenant_id, user_id, f"business_media_review_{payload.decision}", media_id,
              {"revision": entry.revision})
        result = view(media_id, row, entry)
        db.commit()
        response.headers.update(_HEADERS)
        return result
