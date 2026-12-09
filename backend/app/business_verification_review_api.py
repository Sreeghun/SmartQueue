"""Reviewer workflow, unavailable outside explicitly enabled test runs."""

import os
from datetime import datetime
from typing import Literal, Self
from uuid import UUID

import sqlalchemy as sa
from fastapi import Depends, FastAPI, Response
from pydantic import model_validator
from sqlalchemy.orm import Session

from app.business_verification import verification_requests, verification_reviewers, verification_test_decisions
from app.models import Membership, Tenant
from app.schemas import ApiSchema

QUEUE_LIMIT = 50
PLATFORM_PATH = "/api/v1/platform/business-verification"
OWNER_RESULT_PATH = "/api/v1/business-verification/test-result"
Outcome = Literal["approved", "rejected"]
Reason = Literal["details_confirmed", "details_mismatch", "insufficient_evidence"]


class PendingReview(ApiSchema):
    tenant_id: UUID
    submitted_at: datetime
    business_name: str
    business_slug: str
    business_category: str


class ReviewDecision(ApiSchema):
    decision: Outcome
    reason: Reason

    @model_validator(mode="after")
    def matching_reason(self) -> Self:
        if (self.decision == "approved") != (self.reason == "details_confirmed"):
            raise ValueError("The reason must match the decision.")
        return self


class DecisionReceipt(ApiSchema):
    decision: Outcome
    reason: Reason
    decided_at: datetime


class OwnerTestResult(ApiSchema):
    result: DecisionReceipt | None


def _existing_decision(db: Session, tenant_id: UUID) -> sa.RowMapping | None:
    decisions = verification_test_decisions.c
    return db.execute(sa.select(verification_test_decisions).where(
        decisions.tenant_id == tenant_id,
    )).mappings().one_or_none()


def _receipt(row: sa.RowMapping) -> DecisionReceipt:
    return DecisionReceipt.model_validate({
        field: row[field] for field in ("decision", "reason", "decided_at")
    })


def install_business_verification_review_routes(app: FastAPI) -> None:
    from app.main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    def require_test_mode() -> None:
        if not (
            os.environ.get("SMARTQUEUE_ENV") == "test"
            and os.environ.get("SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST") == "true"
        ):
            raise ApiError(404, "NOT_FOUND", "Not found.")

    @app.get(
        f"{PLATFORM_PATH}/pending",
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
            .outerjoin(verification_test_decisions, verification_test_decisions.c.tenant_id == requests.tenant_id)
            .where(
                Tenant.status == "active", requests.requested_by != grants.user_id, ~affiliation,
                verification_test_decisions.c.tenant_id.is_(None),
            )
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

    @app.post(
        f"{PLATFORM_PATH}/requests/{{tenant_id}}/decision",
        dependencies=[Depends(require_test_mode)], responses=SERVICE_ERRORS,
    )
    def decide(
        tenant_id: UUID, payload: ReviewDecision, response: Response, user_id: Principal, db: Database,
    ) -> DecisionReceipt:
        response.headers["Cache-Control"] = "no-store, private"
        grants = verification_reviewers.c
        requests = verification_requests.c
        # Hold the grant through commit so a removal that wins the lock cannot
        # leave behind an authorized write. Tenant-first ordering relative to
        # membership changes matches service_role and serializes competing decisions.
        if db.scalar(sa.select(grants.user_id).where(grants.user_id == user_id).with_for_update()) is None:
            raise ApiError(403, "PERMISSION_DENIED", "Only a platform reviewer can decide requests.")
        unavailable = ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if db.scalar(sa.select(Tenant.id).where(
            Tenant.id == tenant_id, Tenant.status == "active",
        ).with_for_update(of=Tenant)) is None:
            raise unavailable
        if db.scalar(sa.select(requests.tenant_id).where(
            requests.tenant_id == tenant_id, requests.requested_by != user_id,
        )) is None or db.scalar(sa.select(Membership.user_id).where(
            Membership.tenant_id == tenant_id, Membership.user_id == user_id, Membership.status == "active",
        )) is not None:
            raise unavailable

        previous = _existing_decision(db, tenant_id)
        if previous is None:
            previous = db.execute(verification_test_decisions.insert().values(
                tenant_id=tenant_id, reviewed_by=user_id, decision=payload.decision, reason=payload.reason,
            ).returning(*verification_test_decisions.c)).mappings().one()
        elif (previous["reviewed_by"], previous["decision"], previous["reason"]) != (
            user_id, payload.decision, payload.reason,
        ):
            raise ApiError(409, "ALREADY_DECIDED", "This request already has a decision.")
        result = _receipt(previous)
        db.commit()
        return result

    @app.get(
        OWNER_RESULT_PATH, dependencies=[Depends(require_test_mode)], responses=SERVICE_ERRORS,
    )
    def owner_result(response: Response, user_id: Principal, db: Database, tenant: TenantSelector) -> OwnerTestResult:
        response.headers["Cache-Control"] = "no-store, private"
        if service_role(db, tenant, user_id, lock=False) != "owner":
            raise ApiError(403, "PERMISSION_DENIED", "Only a business owner can read their test decision.")
        row = _existing_decision(db, tenant)
        return OwnerTestResult(result=_receipt(row) if row is not None else None)
