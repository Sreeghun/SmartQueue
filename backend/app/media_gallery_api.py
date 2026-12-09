"""Explicit, owner-managed gallery serving for disposable local test stacks."""
import os
from threading import BoundedSemaphore
from typing import Annotated
from uuid import UUID

from fastapi import FastAPI, Path, Response
from pydantic import Field, field_validator
from sqlalchemy import Select, and_, delete, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from .media_cover_api import approved_media_receipts
from .media_processing import ProcessingError
from .media_quarantine import QuarantineError
from .media_review_api import _verified_derivative
from .models import BusinessMedia, BusinessMediaProcessing, BusinessTestGallery, BusinessTestGalleryItem, Tenant
from .schemas import ApiSchema, Error
from .staff_api import audit

MAX_GALLERY_ITEMS = 6
_OWNER_PATH = "/api/v1/test-business-gallery"
_PUBLIC_PATH = "/api/v1/public/businesses/{slug}/test-gallery"
_PROFILE_PATH = "/api/v1/businesses/{business_id}/test-gallery"
_PRIVATE_HEADERS = {"Cache-Control": "private, no-store"}
_PUBLIC_HEADERS = {
    "Cache-Control": "no-store", "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
}
Slug = Annotated[str, Path(min_length=1, max_length=100, pattern=r"^[a-z0-9-]+$")]


class ReplaceTestGallery(ApiSchema):
    expected_version: Annotated[int, Field(strict=True, ge=0, le=2_147_483_646)]
    media_ids: Annotated[list[UUID], Field(max_length=MAX_GALLERY_ITEMS)]

    @field_validator("media_ids")
    @classmethod
    def unique_ids(cls, value: list[UUID]) -> list[UUID]:
        if len(value) != len(set(value)):
            raise ValueError("Select each approved photo only once.")
        return value


class SelectedImage(ApiSchema):
    media_id: UUID
    approval_current: bool


class GalleryView(ApiSchema):
    version: int
    selected: list[SelectedImage]
    approved_candidates: list[UUID]


class GalleryEntry(ApiSchema):
    media_id: UUID


def install_test_gallery_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    errors = SERVICE_ERRORS | {429: {"model": Error}, 503: {"model": Error}}
    reads = BoundedSemaphore(4)

    def unavailable() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    def guard(db: Session) -> None:
        bind = db.get_bind()
        if (os.environ.get("SMARTQUEUE_ENV") != "test"
                or os.environ.get("SMARTQUEUE_ENABLE_TEST_MEDIA_GALLERY") != "true"
                or not isinstance(bind, Engine) or bind.url.drivername != "postgresql+psycopg"
                or bind.url.host != "127.0.0.1" or bind.url.database != "smartqueue_test" or bind.url.query):
            raise unavailable()

    def owner(db: Session, tenant: UUID, actor: UUID) -> None:
        guard(db)
        if service_role(db, tenant, actor, lock=True) != "owner":
            raise ApiError(403, "PERMISSION_DENIED", "Only an owner can manage the test gallery.")

    def selected(db: Session, tenant: UUID) -> list[UUID]:
        return list(db.scalars(select(BusinessTestGalleryItem.media_id).where(
            BusinessTestGalleryItem.tenant_id == tenant,
        ).order_by(BusinessTestGalleryItem.position)))

    def snapshot(db: Session, tenant: UUID, version: int, ids: list[UUID]) -> GalleryView:
        approved = approved_media_receipts("gallery").with_only_columns(BusinessMedia.id).where(
            BusinessMedia.tenant_id == tenant,
        )
        current = set(db.scalars(approved.where(BusinessMedia.id.in_(ids)))) if ids else set()
        candidates = list(db.scalars(approved.order_by(BusinessMedia.created_at.desc(), BusinessMedia.id).limit(20)))
        return GalleryView(version=version, approved_candidates=candidates,
                           selected=[SelectedImage(media_id=mid, approval_current=mid in current) for mid in ids])

    def verified(receipt: BusinessMediaProcessing) -> bytes:
        try:
            return _verified_derivative(receipt)
        except (KeyError, OSError, ProcessingError, QuarantineError):
            raise unavailable() from None

    def public_receipts(business: str | UUID) -> Select[tuple[BusinessMediaProcessing]]:
        return approved_media_receipts("gallery").join(BusinessTestGalleryItem, and_(
            BusinessTestGalleryItem.tenant_id == BusinessMediaProcessing.tenant_id,
            BusinessTestGalleryItem.media_id == BusinessMediaProcessing.media_id,
            BusinessTestGalleryItem.review_revision == 1,
        )).join(Tenant, Tenant.id == BusinessTestGalleryItem.tenant_id).where(
            (Tenant.id == business if isinstance(business, UUID) else Tenant.slug == business),
            Tenant.status == "active",
        )

    @app.get(_OWNER_PATH, responses=errors)
    def status(user_id: Principal, db: Database, tenant_id: TenantSelector, response: Response) -> GalleryView:
        owner(db, tenant_id, user_id)
        response.headers.update(_PRIVATE_HEADERS)
        row = db.get(BusinessTestGallery, tenant_id)
        return snapshot(db, tenant_id, row.version if row else 0, selected(db, tenant_id))

    @app.put(_OWNER_PATH, responses=errors)
    def replace(payload: ReplaceTestGallery, user_id: Principal, db: Database, tenant_id: TenantSelector,
                response: Response) -> GalleryView:
        owner(db, tenant_id, user_id)
        response.headers.update(_PRIVATE_HEADERS)
        row = db.get(BusinessTestGallery, tenant_id)
        version = row.version if row else 0
        if version != payload.expected_version:
            raise ApiError(409, "MEDIA_PUBLICATION_CONFLICT", "The test gallery has changed. Reload it before saving.")
        ids = payload.media_ids
        before = selected(db, tenant_id)
        if ids:
            approved = {receipt.media_id: receipt for receipt in db.scalars(
                approved_media_receipts("gallery").where(
                    BusinessMedia.tenant_id == tenant_id, BusinessMedia.id.in_(ids),
                ))}
            if set(ids) != set(approved):
                raise ApiError(409, "MEDIA_GALLERY_NOT_APPROVED", "Every selected gallery photo needs current approval.")
            if not reads.acquire(blocking=False):
                raise ApiError(429, "MEDIA_PUBLICATION_BUSY", "Gallery verification is busy. Try again shortly.", 5)
            try:
                for mid in ids:
                    verified(approved[mid])
            finally:
                reads.release()
        if before == ids:
            return snapshot(db, tenant_id, version, ids)
        if row is None:
            row = BusinessTestGallery(tenant_id=tenant_id, version=version + 1)
            db.add(row)
        else:
            row.version += 1
        db.flush()
        db.execute(delete(BusinessTestGalleryItem).where(BusinessTestGalleryItem.tenant_id == tenant_id))
        db.add_all([BusinessTestGalleryItem(tenant_id=tenant_id, position=index, media_id=mid, review_revision=1)
                    for index, mid in enumerate(ids)])
        audit(db, tenant_id, user_id, "test_business_gallery_updated", tenant_id,
              {"version": row.version, "before": [str(mid) for mid in before], "after": [str(mid) for mid in ids]})
        result = snapshot(db, tenant_id, row.version, ids)
        db.commit()
        return result

    def list_gallery(business: str | UUID, db: Session, response: Response) -> list[GalleryEntry]:
        guard(db)
        response.headers.update(_PUBLIC_HEADERS)
        query = public_receipts(business).with_only_columns(BusinessTestGalleryItem.media_id).order_by(
            BusinessTestGalleryItem.position,
        ).limit(MAX_GALLERY_ITEMS)
        return [GalleryEntry(media_id=mid) for mid in db.scalars(query)]

    def gallery_image(business: str | UUID, media_id: UUID, db: Session) -> Response:
        guard(db)
        if not reads.acquire(blocking=False):
            raise ApiError(429, "MEDIA_PUBLICATION_BUSY", "Gallery serving is busy. Try again shortly.", 5)
        try:
            receipt = db.scalar(public_receipts(business).where(BusinessTestGalleryItem.media_id == media_id))
            if receipt is None:
                raise unavailable()
            data = verified(receipt)
        finally:
            reads.release()
        return Response(data, media_type="image/png",
                        headers=_PUBLIC_HEADERS | {"Content-Disposition": 'inline; filename="gallery.png"'})

    @app.get(_PUBLIC_PATH, responses=errors, name="list_gallery")
    def list_by_slug(slug: Slug, db: Database, response: Response) -> list[GalleryEntry]:
        return list_gallery(slug, db, response)

    @app.get(_PUBLIC_PATH + "/{media_id}", responses={
        **errors, 200: {"content": {"image/png": {"schema": {"type": "string", "format": "binary"}}}},
    }, response_class=Response, name="gallery_image")
    def image_by_slug(slug: Slug, media_id: UUID, db: Database) -> Response:
        return gallery_image(slug, media_id, db)

    # Local profile UI uses the canonical tenant UUID. These test aliases do not
    # extend the production/generated client contract.
    @app.get(_PROFILE_PATH, include_in_schema=False)
    def list_by_id(business_id: UUID, db: Database, response: Response) -> list[GalleryEntry]:
        return list_gallery(business_id, db, response)

    @app.get(_PROFILE_PATH + "/{media_id}", include_in_schema=False)
    def image_by_id(business_id: UUID, media_id: UUID, db: Database) -> Response:
        return gallery_image(business_id, media_id, db)
