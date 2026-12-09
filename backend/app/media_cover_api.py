"""Explicitly opted-in local test serving of one approved sanitized cover per tenant."""
import os
from threading import BoundedSemaphore
from typing import Annotated, Literal
from uuid import UUID

from fastapi import FastAPI, Path, Response
from pydantic import Field
from sqlalchemy import Select, and_, exists, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, aliased

from .media_processing import ProcessingError
from .media_quarantine import QuarantineError
from .media_review_api import _verified_derivative
from .models import BusinessCoverPublication, BusinessMedia, BusinessMediaProcessing, BusinessMediaReview, Tenant
from .schemas import ApiSchema, Error
from .staff_api import audit

_MAX_VERSION = 2_147_483_646
_PUBLIC_HEADERS = {
    "Cache-Control": "no-store",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Disposition": 'inline; filename="cover.png"',
    "X-Robots-Tag": "noindex, nofollow, noarchive",
}


class RevokeCoverPublication(ApiSchema):
    expected_version: Annotated[int, Field(strict=True, ge=0, le=_MAX_VERSION)]


class PublishCover(RevokeCoverPublication):
    media_id: UUID
    review_revision: Annotated[int, Field(strict=True, ge=1, le=1)]


class CoverPublicationView(ApiSchema):
    version: int
    media_id: UUID | None
    review_revision: int | None
    approval_current: bool


def approved_media_receipts(purpose: Literal["cover", "gallery"]) -> Select[tuple[BusinessMediaProcessing]]:
    successor = aliased(BusinessMediaReview)
    return select(BusinessMediaProcessing).select_from(BusinessMediaProcessing).join(BusinessMedia, and_(
        BusinessMedia.tenant_id == BusinessMediaProcessing.tenant_id,
        BusinessMedia.id == BusinessMediaProcessing.media_id,
    )).join(BusinessMediaReview, and_(
        BusinessMediaReview.tenant_id == BusinessMediaProcessing.tenant_id,
        BusinessMediaReview.media_id == BusinessMediaProcessing.media_id,
        BusinessMediaReview.claim_id == BusinessMediaProcessing.claim_id,
        BusinessMediaReview.artifact_sha256 == BusinessMediaProcessing.artifact_sha256,
    )).where(
        BusinessMedia.purpose == purpose, BusinessMedia.status == "quarantined",
        BusinessMediaProcessing.state == "ready",
        BusinessMediaReview.revision == 1, BusinessMediaReview.decision == "approve",
        ~exists(select(successor.revision).where(
            successor.tenant_id == BusinessMediaReview.tenant_id,
            successor.media_id == BusinessMediaReview.media_id,
            successor.revision > BusinessMediaReview.revision,
        )).correlate(BusinessMediaReview),
    )


def install_media_cover_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    owner_path = "/api/v1/business-cover-publication"
    errors = SERVICE_ERRORS | {409: {"model": Error}, 429: {"model": Error}, 503: {"model": Error}}
    reads = BoundedSemaphore(4)

    def unavailable() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    def guard(db: Session) -> None:
        bind = db.get_bind()
        if (os.environ.get("SMARTQUEUE_ENV") != "test"
                or os.environ.get("SMARTQUEUE_ENABLE_TEST_MEDIA_COVER_PUBLICATION") != "true"
                or not isinstance(bind, Engine) or bind.url.drivername != "postgresql+psycopg"
                or bind.url.host != "127.0.0.1" or bind.url.database != "smartqueue_test" or bind.url.query):
            raise unavailable()

    def owner(db: Session, tenant_id: UUID, actor: UUID) -> None:
        guard(db)
        if service_role(db, tenant_id, actor, lock=True) != "owner":
            raise ApiError(403, "PERMISSION_DENIED", "Only the owner may publish the business cover.")

    def output(row: BusinessCoverPublication | None, *, eligible: bool = False) -> CoverPublicationView:
        return CoverPublicationView(
            version=row.version if row else 0, media_id=row.media_id if row else None,
            review_revision=row.review_revision if row else None, approval_current=eligible,
        )

    def check_version(current: BusinessCoverPublication | None, expected: int) -> None:
        if expected != (current.version if current else 0):
            raise ApiError(409, "MEDIA_PUBLICATION_CONFLICT", "The cover publication has changed.")

    def approved(db: Session, tenant: UUID, media: UUID) -> BusinessMediaProcessing | None:
        return db.scalar(approved_media_receipts("cover").where(BusinessMedia.tenant_id == tenant, BusinessMedia.id == media))

    def bytes_for(receipt: BusinessMediaProcessing) -> bytes:
        try:
            return _verified_derivative(receipt)
        except (KeyError, OSError, ProcessingError, QuarantineError):
            raise unavailable() from None

    @app.get(owner_path, responses=errors)
    def status(user_id: Principal, db: Database, tenant_id: TenantSelector) -> CoverPublicationView:
        owner(db, tenant_id, user_id)
        row = db.get(BusinessCoverPublication, tenant_id)
        eligible = bool(row and row.media_id and approved(db, tenant_id, row.media_id))
        return output(row, eligible=eligible)

    @app.post(owner_path, responses=errors)
    def publish(payload: PublishCover, user_id: Principal, db: Database, tenant_id: TenantSelector,
                ) -> CoverPublicationView:
        owner(db, tenant_id, user_id)
        row = db.get(BusinessCoverPublication, tenant_id)
        check_version(row, payload.expected_version)
        receipt = approved(db, tenant_id, payload.media_id)
        if receipt is None:
            raise ApiError(409, "MEDIA_COVER_NOT_APPROVED", "Select a cover with a current approval.")
        if not reads.acquire(blocking=False):
            raise ApiError(429, "MEDIA_PUBLICATION_BUSY", "Cover verification is busy. Try again shortly.", 5)
        try:
            bytes_for(receipt)
        finally:
            reads.release()
        if row is not None and row.media_id == payload.media_id and row.review_revision == payload.review_revision:
            return output(row, eligible=True)
        if row is None:
            row = BusinessCoverPublication(tenant_id=tenant_id, version=0)
            db.add(row)
        row.version += 1
        row.media_id, row.review_revision = payload.media_id, payload.review_revision
        audit(db, tenant_id, user_id, "business_cover_published", payload.media_id,
              {"version": row.version, "review_revision": payload.review_revision})
        result = output(row, eligible=True)
        db.commit()
        return result

    @app.post(f"{owner_path}/revoke", responses=errors)
    def revoke(payload: RevokeCoverPublication, user_id: Principal, db: Database,
               tenant_id: TenantSelector) -> CoverPublicationView:
        owner(db, tenant_id, user_id)
        row = db.get(BusinessCoverPublication, tenant_id)
        check_version(row, payload.expected_version)
        if row is None or row.media_id is None:
            return output(row)
        prior = row.media_id
        row.media_id, row.review_revision = None, None
        row.version += 1
        audit(db, tenant_id, user_id, "business_cover_unpublished", prior, {"version": row.version})
        result = output(row)
        db.commit()
        return result

    @app.get("/api/v1/public/businesses/{slug}/cover", responses={
        **errors, 200: {"content": {"image/png": {"schema": {"type": "string", "format": "binary"}}}},
    }, response_class=Response)
    def public_cover(slug: Annotated[str, Path(min_length=1, max_length=100, pattern=r"^[a-z0-9-]+$")],
                     db: Database) -> Response:
        guard(db)
        if not reads.acquire(blocking=False):
            raise ApiError(429, "MEDIA_PUBLICATION_BUSY", "Cover serving is busy. Try again shortly.", 5)
        try:
            # Resolve active tenant, selected publication and exact review as one statement.
            receipt = db.scalar(approved_media_receipts("cover").join(BusinessCoverPublication, and_(
                BusinessCoverPublication.tenant_id == BusinessMediaReview.tenant_id,
                BusinessCoverPublication.media_id == BusinessMediaReview.media_id,
                BusinessCoverPublication.review_revision == BusinessMediaReview.revision,
            )).join(Tenant, Tenant.id == BusinessCoverPublication.tenant_id).where(
                Tenant.slug == slug, Tenant.status == "active",
            ))
            if receipt is None:
                raise unavailable()
            data = bytes_for(receipt)
        finally:
            reads.release()
        return Response(data, media_type="image/png", headers=_PUBLIC_HEADERS)
