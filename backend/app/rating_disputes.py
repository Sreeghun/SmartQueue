"""Test-only reporting of numeric ratings to independent platform reviewers."""
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import FastAPI, Query, Response
from pydantic import Field
from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, String, exists, select, text
from sqlalchemy.orm import Mapped, mapped_column

from .models import Base, CreatedAt, Membership, RatingModerationEvent, RatingTestReviewer, ScheduleBooking, Tenant
from .models import VerifiedRating
from .rating_moderation import require_rating_test_db
from .schemas import ApiSchema, UtcTimestamp
from .staff_api import audit

STAFF = "/api/v1/staff/rating-disputes"
REVIEW = "/api/v1/platform/rating-disputes"
Reason = Literal["eligibility_concern", "integrity_concern"]
Disposition = Literal["dismissed", "hidden", "superseded"]
Version = Annotated[int, Field(strict=True, ge=1, le=9_223_372_036_854_775_807)]
Offset = Annotated[int, Query(ge=0, le=10000)]


class RatingDispute(CreatedAt, Base):
    __tablename__ = "rating_test_disputes"
    __table_args__ = (
        CheckConstraint("rating_version > 0 AND stars BETWEEN 1 AND 5", name="ck_rating_dispute_snapshot"),
        CheckConstraint("reason IN ('eligibility_concern','integrity_concern')", name="ck_rating_dispute_reason"),
        CheckConstraint(
            "(disposition IS NULL AND decided_at IS NULL AND decided_by IS NULL) OR "
            "(disposition IS NOT NULL AND disposition IN ('dismissed','hidden','superseded') "
            "AND decided_at IS NOT NULL AND decided_by IS NOT NULL)", name="ck_rating_dispute_resolution",
        ),
        Index("ix_open_rating_disputes", "created_at", "review_ref", "rating_version",
              postgresql_where=text("disposition IS NULL")),
    )
    review_ref: Mapped[UUID] = mapped_column(ForeignKey("verified_ratings.review_ref"), primary_key=True)
    rating_version: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    stars: Mapped[int]
    reason: Mapped[str] = mapped_column(String(24))
    filed_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    disposition: Mapped[str | None] = mapped_column(String(12))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))


class FileDispute(ApiSchema):
    rating_version: Version
    reason: Reason


class DecideDispute(ApiSchema):
    rating_version: Version
    decision: Literal["dismiss", "hide"]


class RatingSummary(ApiSchema):
    review_ref: UUID
    rating_version: int
    stars: int


class DisputeView(RatingSummary):
    reason: Reason
    disposition: Disposition | None
    submitted_at: UtcTimestamp


class ReviewerDispute(DisputeView):
    business: str
    can_hide: bool


def view(row: RatingDispute) -> DisputeView:
    return DisputeView.model_validate({"review_ref": row.review_ref, "rating_version": row.rating_version,
        "stars": row.stars, "reason": row.reason, "disposition": row.disposition, "submitted_at": row.created_at})


def install_rating_dispute_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    rating, report = VerifiedRating, RatingDispute
    book = ScheduleBooking

    def not_found() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    def tenant_role(db: Database, response: Response, tenant_id: UUID, user_id: UUID, *, write: bool = False) -> None:
        require_rating_test_db(db)
        response.headers["Cache-Control"] = "no-store, private"
        if service_role(db, tenant_id, user_id, lock=write) not in {"owner", "manager"}:
            raise ApiError(403, "PERMISSION_DENIED", "Only business owners and managers may manage reports.")

    def business_ratings(tenant_id: UUID, user_id: UUID):
        return select(rating).join(book, (book.id == rating.booking_id) & (book.tenant_id == rating.tenant_id)).where(
            rating.tenant_id == tenant_id, book.status == "completed", book.customer_id != user_id,
        )

    def reviewer_reports(user_id: UUID):
        affiliated = exists().where(Membership.tenant_id == rating.tenant_id,
                                    Membership.user_id == user_id, Membership.status == "active")
        return select(report, rating, Tenant.name).join(rating, rating.review_ref == report.review_ref).join(
            Tenant, Tenant.id == rating.tenant_id,
        ).join(book, (book.id == rating.booking_id) & (book.tenant_id == rating.tenant_id)).where(
            Tenant.status == "active", book.customer_id != user_id, report.filed_by != user_id, ~affiliated,
        )

    @app.get(STAFF + "/ratings", responses=SERVICE_ERRORS)
    def candidates(response: Response, user_id: Principal, db: Database, tenant_id: TenantSelector,
                   offset: Offset = 0) -> list[RatingSummary]:
        tenant_role(db, response, tenant_id, user_id)
        rows = db.scalars(business_ratings(tenant_id, user_id).where(~rating.hidden)
                          .order_by(rating.created_at.desc(), rating.review_ref.desc()).offset(offset).limit(50))
        return [RatingSummary(review_ref=row.review_ref, rating_version=row.review_version, stars=row.stars)
                for row in rows]

    @app.get(STAFF, responses=SERVICE_ERRORS)
    def business_reports(response: Response, user_id: Principal, db: Database, tenant_id: TenantSelector,
                         offset: Offset = 0) -> list[DisputeView]:
        tenant_role(db, response, tenant_id, user_id)
        eligible = business_ratings(tenant_id, user_id).with_only_columns(rating.review_ref)
        rows = db.scalars(select(report).where(report.review_ref.in_(eligible))
                          .order_by(report.created_at.desc(), report.review_ref.desc(), report.rating_version.desc())
                          .offset(offset).limit(50))
        return [view(row) for row in rows]

    @app.put(STAFF + "/{review_ref}", responses=SERVICE_ERRORS)
    def file_report(review_ref: UUID, payload: FileDispute, response: Response,
                    user_id: Principal, db: Database, tenant_id: TenantSelector) -> DisputeView:
        tenant_role(db, response, tenant_id, user_id, write=True)
        row = db.scalar(business_ratings(tenant_id, user_id).where(rating.review_ref == review_ref))
        if row is None:
            raise not_found()
        previous = db.get(report, (review_ref, payload.rating_version))
        if previous is not None:
            if previous.reason != payload.reason:
                raise ApiError(409, "DISPUTE_ALREADY_FILED", "A report already exists for this rating version.")
            return view(previous)
        if row.hidden or row.review_version != payload.rating_version:
            raise ApiError(409, "STALE_VERSION", "Refresh the current visible ratings before reporting.")
        entry = report(review_ref=review_ref, rating_version=row.review_version, stars=row.stars,
                       reason=payload.reason, filed_by=user_id)
        db.add(entry)
        audit(db, tenant_id, user_id, "rating_dispute_filed", review_ref,
              {"rating_version": row.review_version, "reason": payload.reason})
        db.flush()
        result = view(entry)
        db.commit()
        return result

    @app.get(REVIEW, responses=SERVICE_ERRORS)
    def open_reports(response: Response, user_id: Principal, db: Database,
                     offset: Offset = 0) -> list[ReviewerDispute]:
        require_rating_test_db(db)
        response.headers["Cache-Control"] = "no-store, private"
        if db.get(RatingTestReviewer, user_id) is None:
            raise ApiError(403, "PERMISSION_DENIED", "Only independent reviewers may see reports.")
        query = reviewer_reports(user_id).where(report.disposition.is_(None),
            exists().where(RatingTestReviewer.user_id == user_id))
        rows = db.execute(query.order_by(report.created_at, report.review_ref, report.rating_version)
                          .offset(offset).limit(50))
        return [ReviewerDispute(**view(item).model_dump(), business=name,
                 can_hide=not row.hidden and row.review_version == item.rating_version)
                for item, row, name in rows]

    @app.put(REVIEW + "/{review_ref}/decision", responses=SERVICE_ERRORS)
    def decide_report(review_ref: UUID, payload: DecideDispute, response: Response,
                      user_id: Principal, db: Database) -> DisputeView:
        require_rating_test_db(db)
        response.headers["Cache-Control"] = "no-store, private"
        if db.scalar(select(RatingTestReviewer.user_id).where(
            RatingTestReviewer.user_id == user_id,
        ).with_for_update()) is None:
            raise ApiError(403, "PERMISSION_DENIED", "Only independent reviewers may decide reports.")
        tenant_id = db.scalar(select(rating.tenant_id).where(rating.review_ref == review_ref))
        if tenant_id is None or db.scalar(select(Tenant.id).where(
            Tenant.id == tenant_id, Tenant.status == "active",
        ).with_for_update(of=Tenant)) is None:
            raise not_found()
        joined = db.execute(reviewer_reports(user_id).where(
            report.review_ref == review_ref, report.rating_version == payload.rating_version,
        )).one_or_none()
        if joined is None:
            raise not_found()
        dispute, row, _ = joined
        changed = row.hidden or row.review_version != dispute.rating_version
        if dispute.disposition is not None:
            if (dispute.disposition == "hidden") == (payload.decision == "hide"):
                return view(dispute)
            raise ApiError(409, "DISPUTE_ALREADY_DECIDED", "The report has already been resolved.")
        if payload.decision == "hide" and changed:
            raise ApiError(409, "STALE_VERSION", "The rating changed; close the old report without hiding it.")
        if payload.decision == "hide":
            row.hidden = True
            row.review_version += 1
            db.add(RatingModerationEvent(review_ref=review_ref, version=row.review_version, actor_id=user_id,
                hidden=True, reason="integrity_issue" if dispute.reason == "integrity_concern" else "eligibility_invalid"))
            dispute.disposition = "hidden"
        else:
            dispute.disposition = "superseded" if changed else "dismissed"
        dispute.decided_at, dispute.decided_by = datetime.now(UTC), user_id
        result = view(dispute)
        db.commit()
        return result
