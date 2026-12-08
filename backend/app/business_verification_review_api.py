"""Read-only reviewer prototype, unavailable outside explicitly enabled test runs."""

import os
from datetime import datetime
from uuid import UUID

import sqlalchemy as sa
from fastapi import Depends, FastAPI, Response

from app.business_verification import verification_requests, verification_reviewers
from app.models import Membership, Tenant
from app.schemas import ApiSchema

QUEUE_LIMIT = 50


class PendingReview(ApiSchema):
    tenant_id: UUID
    submitted_at: datetime
    business_name: str
    business_slug: str
    business_category: str


def install_business_verification_review_routes(app: FastAPI) -> None:
    from app.main import ApiError, Database, Principal, SERVICE_ERRORS

    def require_test_mode() -> None:
        if not (
            os.environ.get("SMARTQUEUE_ENV") == "test"
            and os.environ.get("SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST") == "true"
        ):
            raise ApiError(404, "NOT_FOUND", "Not found.")

    @app.get(
        "/api/v1/platform/business-verification/pending",
        dependencies=[Depends(require_test_mode)], responses=SERVICE_ERRORS,
    )
    def list_pending(response: Response, user_id: Principal, db: Database) -> list[PendingReview]:
        response.headers["Cache-Control"] = "no-store, private"
        requests = verification_requests.c
        grants = verification_reviewers.c
        affiliation = (
            sa.select(Membership.user_id)
            .where(
                Membership.user_id == grants.user_id, Membership.tenant_id == requests.tenant_id,
                Membership.status == "active",
            )
            .correlate(verification_reviewers, verification_requests)
            .exists()
        )
        pending = (
            sa.select(
                requests.tenant_id, requests.submitted_at, requests.business_name,
                requests.business_slug, requests.business_category,
            )
            .join(Tenant, Tenant.id == requests.tenant_id)
            .where(Tenant.status == "active", requests.requested_by != grants.user_id, ~affiliation)
            .order_by(requests.submitted_at, requests.tenant_id)
            .limit(QUEUE_LIMIT)
            .correlate(verification_reviewers)
            .lateral("pending")
        )
        # Read grant and data in one snapshot. LEFT JOIN distinguishes no grant
        # from a legitimate reviewer whose queue contains no visible requests.
        rows = db.execute(
            sa.select(pending)
            .select_from(verification_reviewers.outerjoin(pending, sa.true()))
            .where(grants.user_id == user_id)
            .order_by(pending.c.submitted_at, pending.c.tenant_id)
        ).mappings().all()
        if not rows:
            raise ApiError(403, "PERMISSION_DENIED", "Only a platform reviewer can read pending requests.")
        return [PendingReview.model_validate(dict(row)) for row in rows if row["tenant_id"] is not None]
