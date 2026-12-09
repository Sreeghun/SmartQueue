"""Independent moderation for numeric ratings, restricted to disposable tests."""

import os
from typing import Literal, Self
from uuid import UUID

from fastapi import FastAPI, Response
from pydantic import Field, model_validator
from sqlalchemy import exists, select, true
from sqlalchemy.orm import Session

from .models import Membership, RatingModerationEvent, RatingTestReviewer, ScheduleBooking, Tenant, VerifiedRating
from .schemas import ApiSchema


class ModerationRating(ApiSchema):
    review_ref: UUID
    business: str
    stars: int
    hidden: bool
    review_version: int


class RatingDecision(ApiSchema):
    hidden: bool = Field(strict=True)
    reason: Literal["eligibility_invalid", "integrity_issue", "restored_after_review"]
    expected_version: int = Field(ge=1, le=9_223_372_036_854_775_807, strict=True)

    @model_validator(mode="after")
    def matching_reason(self) -> Self:
        if self.hidden == (self.reason == "restored_after_review"):
            raise ValueError("The reason must match the moderation action.")
        return self


def require_rating_test_db(db: Session) -> None:
    from sqlalchemy.engine import Engine

    from .main import ApiError

    engine = db.get_bind()
    if not isinstance(engine, Engine):
        engine = engine.engine
    url = engine.url
    if (
        os.environ.get("SMARTQUEUE_ENV") != "test"
        or os.environ.get("SMARTQUEUE_ENABLE_RATING_MODERATION_TEST") != "true"
        or url.drivername != "postgresql+psycopg" or url.host not in {"127.0.0.1", "::1"}
        or url.database != "smartqueue_test" or url.query
    ):
        raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

def install_rating_moderation_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS

    def eligible_rating(reviewer: UUID):
        affiliation = exists().where(Membership.tenant_id == VerifiedRating.tenant_id,
                                     Membership.user_id == reviewer, Membership.status == "active")
        return (select(VerifiedRating.review_ref, Tenant.name.label("business"), VerifiedRating.stars,
                       VerifiedRating.hidden, VerifiedRating.review_version)
                .join(Tenant, Tenant.id == VerifiedRating.tenant_id)
                .join(ScheduleBooking, (ScheduleBooking.id == VerifiedRating.booking_id)
                      & (ScheduleBooking.tenant_id == VerifiedRating.tenant_id))
                .where(Tenant.status == "active", ScheduleBooking.customer_id != reviewer, ~affiliation))

    @app.get("/api/v1/platform/rating-moderation", responses=SERVICE_ERRORS)
    def list_ratings(response: Response, reviewer: Principal, db: Database) -> list[ModerationRating]:
        require_rating_test_db(db)
        response.headers["Cache-Control"] = "no-store, private"
        # Keep the reviewer grant and its data in one statement snapshot.
        ratings = eligible_rating(reviewer).order_by(
            VerifiedRating.created_at.desc(), VerifiedRating.review_ref.desc(),
        ).limit(50).lateral()
        rows = db.execute(select(ratings).select_from(RatingTestReviewer).outerjoin(
            ratings, true(),
        ).where(RatingTestReviewer.user_id == reviewer)).mappings().all()
        if not rows:
            raise ApiError(403, "PERMISSION_DENIED", "Only a rating reviewer may read this list.")
        return [ModerationRating.model_validate(dict(row)) for row in rows if row["review_ref"] is not None]

    @app.post("/api/v1/platform/rating-moderation/{review_ref}/decision", responses=SERVICE_ERRORS)
    def decide(review_ref: UUID, payload: RatingDecision, response: Response,
               reviewer: Principal, db: Database) -> ModerationRating:
        require_rating_test_db(db)
        response.headers["Cache-Control"] = "no-store, private"
        if db.scalar(select(RatingTestReviewer.user_id).where(
            RatingTestReviewer.user_id == reviewer,
        ).with_for_update()) is None:
            raise ApiError(403, "PERMISSION_DENIED", "Only a rating reviewer may decide.")
        tenant_id = db.scalar(select(VerifiedRating.tenant_id).where(VerifiedRating.review_ref == review_ref))
        if tenant_id is None or db.scalar(select(Tenant.id).where(
            Tenant.id == tenant_id, Tenant.status == "active",
        ).with_for_update(of=Tenant)) is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        view = db.execute(eligible_rating(reviewer).where(
            VerifiedRating.review_ref == review_ref,
        )).mappings().one_or_none()
        if view is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if view["review_version"] != payload.expected_version:
            raise ApiError(409, "STALE_VERSION", "Refresh the rating before retrying.")
        result = ModerationRating.model_validate(dict(view))
        if result.hidden != payload.hidden:
            rating = db.scalar(select(VerifiedRating).where(VerifiedRating.review_ref == review_ref))
            assert rating is not None
            rating.hidden = payload.hidden
            rating.review_version += 1
            db.add(RatingModerationEvent(
                review_ref=review_ref, version=rating.review_version, actor_id=reviewer,
                hidden=rating.hidden, reason=payload.reason,
            ))
            result.hidden, result.review_version = rating.hidden, rating.review_version
            db.commit()
        return result
