"""Local synthetic professional intake; no credential uploads or verification badges."""

import os
from typing import Literal
from uuid import UUID

from fastapi import FastAPI, Response
from sqlalchemy import Engine, and_, select, true
from sqlalchemy.orm import Session

from .business_verification import verification_reviewers
from .business_verification_api import SubmitRequest
from .business_verification_review_api import DecisionReceipt, ReviewDecision, SubmitTestEvidence
from .models import (
    Membership,
    Professional,
    ProfessionalVerificationDecision,
    ProfessionalVerificationEvidence,
    ProfessionalVerificationRequest,
    Tenant,
)
from .schemas import ApiSchema, UtcTimestamp
from .staff_api import audit


class ProfessionalVerificationStatus(ApiSchema):
    status: Literal["not_requested", "requested", "details_changed"]
    submitted_at: UtcTimestamp | None = None


class ProfessionalEvidenceReceipt(ApiSchema):
    registry_reference: str
    submitted_at: UtcTimestamp


def require_professional_test(db: Session) -> None:
    from .main import ApiError

    bind = db.get_bind()
    if (os.environ.get("SMARTQUEUE_ENV") != "test"
            or os.environ.get("SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION") != "true"
            or not isinstance(bind, Engine) or bind.url.drivername != "postgresql+psycopg"
            or bind.url.host != "127.0.0.1" or bind.url.database != "smartqueue_test" or bind.url.query):
        raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")


class ProfessionalReviewDecision(ReviewDecision, SubmitTestEvidence):
    """Require the exact synthetic reference the reviewer saw."""


class PendingProfessionalReview(ApiSchema):
    tenant_id: UUID
    professional_id: UUID
    business_name: str
    professional_name: str
    specialty: str
    submitted_at: UtcTimestamp
    registry_reference: str | None = None


def install_professional_verification_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    path = "/api/v1/professionals/{professional_id}/test-verification-request"

    def load(db: Database, tenant: UUID, user: UUID, professional_id: UUID, *, lock: bool) -> Professional:
        require_professional_test(db)
        if service_role(db, tenant, user, lock=lock) != "owner":
            raise ApiError(403, "PERMISSION_DENIED", "Only a business owner can request professional verification.")
        query = select(Professional).where(
            Professional.id == professional_id, Professional.tenant_id == tenant, Professional.active,
        )
        row = db.scalar(query.with_for_update(of=Professional) if lock else query)
        if row is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        return row

    def render(row: Professional, receipt: ProfessionalVerificationRequest | None) -> ProfessionalVerificationStatus:
        if receipt is None:
            return ProfessionalVerificationStatus(status="not_requested")
        changed = receipt.name != row.name or receipt.specialty != row.specialty
        return ProfessionalVerificationStatus(
            status="details_changed" if changed else "requested", submitted_at=receipt.created_at,
        )

    @app.get(path, responses=SERVICE_ERRORS, include_in_schema=False)
    def status(professional_id: UUID, response: Response, user_id: Principal, db: Database,
               tenant: TenantSelector) -> ProfessionalVerificationStatus:
        response.headers["Cache-Control"] = "private, no-store"
        row = load(db, tenant, user_id, professional_id, lock=False)
        return render(row, db.get(ProfessionalVerificationRequest, (tenant, professional_id)))

    @app.post(path, responses=SERVICE_ERRORS, include_in_schema=False)
    def submit(professional_id: UUID, payload: SubmitRequest, response: Response, user_id: Principal,
               db: Database, tenant: TenantSelector) -> ProfessionalVerificationStatus:
        response.headers["Cache-Control"] = "private, no-store"
        row = load(db, tenant, user_id, professional_id, lock=True)
        receipt = db.get(ProfessionalVerificationRequest, (tenant, professional_id))
        if receipt is None:
            receipt = ProfessionalVerificationRequest(
                tenant_id=tenant, professional_id=professional_id, requested_by=user_id,
                name=row.name, specialty=row.specialty,
            )
            db.add(receipt)
            audit(db, tenant, user_id, "test_professional_verification_requested", professional_id, {})
            db.flush()
        result = render(row, receipt)
        db.commit()
        return result



    evidence_path = "/api/v1/professionals/{professional_id}/test-verification-evidence"

    def evidence_request(db: Database, row: Professional, user_id: UUID) -> None:
        receipt = db.get(ProfessionalVerificationRequest, (row.tenant_id, row.id))
        if receipt is None or receipt.requested_by != user_id:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Test request unavailable.")
        if receipt.name != row.name or receipt.specialty != row.specialty:
            raise ApiError(409, "PROFESSIONAL_DETAILS_CHANGED", "Professional details changed after attestation.")

    def evidence_receipt(evidence: ProfessionalVerificationEvidence) -> ProfessionalEvidenceReceipt:
        return ProfessionalEvidenceReceipt(
            registry_reference=evidence.registry_reference, submitted_at=evidence.created_at,
        )

    @app.get(evidence_path, responses=SERVICE_ERRORS, include_in_schema=False)
    def read_evidence(professional_id: UUID, response: Response, user_id: Principal, db: Database,
                      tenant: TenantSelector) -> ProfessionalEvidenceReceipt | None:
        response.headers["Cache-Control"] = "private, no-store"
        row = load(db, tenant, user_id, professional_id, lock=True)
        evidence_request(db, row, user_id)
        existing = db.get(ProfessionalVerificationEvidence, (tenant, professional_id))
        return evidence_receipt(existing) if existing is not None else None

    @app.post(evidence_path, responses=SERVICE_ERRORS, include_in_schema=False)
    def submit_evidence(professional_id: UUID, payload: SubmitTestEvidence, response: Response, user_id: Principal,
                        db: Database, tenant: TenantSelector) -> ProfessionalEvidenceReceipt:
        response.headers["Cache-Control"] = "private, no-store"
        row = load(db, tenant, user_id, professional_id, lock=True)
        evidence_request(db, row, user_id)
        existing = db.get(ProfessionalVerificationEvidence, (tenant, professional_id))
        if existing is None:
            existing = ProfessionalVerificationEvidence(
                tenant_id=tenant, professional_id=professional_id, registry_reference=payload.registry_reference,
            )
            db.add(existing)
            audit(db, tenant, user_id, "test_professional_verification_evidence_recorded", professional_id, {})
            db.flush()
        elif existing.registry_reference != payload.registry_reference:
            raise ApiError(409, "PROFESSIONAL_EVIDENCE_EXISTS", "A different test reference is already recorded.")
        result = evidence_receipt(existing)
        db.commit()
        return result

    def decision_receipt(decision: ProfessionalVerificationDecision) -> DecisionReceipt:
        return DecisionReceipt.model_validate({
            "decision": decision.decision, "reason": decision.reason, "decided_at": decision.created_at,
        })

    @app.get("/api/v1/professionals/{professional_id}/test-verification-result",
             responses=SERVICE_ERRORS, include_in_schema=False)
    def owner_result(professional_id: UUID, response: Response, user_id: Principal, db: Database,
                     tenant: TenantSelector) -> DecisionReceipt | None:
        response.headers["Cache-Control"] = "private, no-store"
        row = load(db, tenant, user_id, professional_id, lock=True)
        evidence_request(db, row, user_id)
        existing = db.get(ProfessionalVerificationDecision, (tenant, professional_id))
        return decision_receipt(existing) if existing is not None else None

    @app.post("/api/v1/platform/professional-verification/{tenant_id}/{professional_id}/test-decision",
              responses=SERVICE_ERRORS, include_in_schema=False)
    def decide(tenant_id: UUID, professional_id: UUID, payload: ProfessionalReviewDecision, response: Response,
               user_id: Principal, db: Database) -> DecisionReceipt:
        response.headers["Cache-Control"] = "private, no-store"
        require_professional_test(db)
        grant = verification_reviewers.c
        if db.scalar(select(grant.user_id).where(grant.user_id == user_id).with_for_update()) is None:
            raise ApiError(403, "PERMISSION_DENIED", "Only a platform reviewer can decide test requests.")
        # Hold grant, then tenant, then professional. Membership changes and professional
        # edits serialize at the tenant, as do evidence and competing decisions.
        unavailable = ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if db.scalar(select(Tenant.id).where(Tenant.id == tenant_id, Tenant.status == "active")
                     .with_for_update(of=Tenant)) is None:
            raise unavailable
        affiliated = db.scalar(select(Membership.user_id).where(
            Membership.tenant_id == tenant_id, Membership.user_id == user_id, Membership.status == "active",
        ))
        key = (tenant_id, professional_id)
        receipt = db.get(ProfessionalVerificationRequest, key)
        if affiliated is not None or receipt is None or receipt.requested_by == user_id:
            raise unavailable
        row = db.scalar(select(Professional).where(
            Professional.tenant_id == tenant_id, Professional.id == professional_id, Professional.active,
        ).with_for_update(of=Professional))
        if row is None:
            raise unavailable
        if row.name != receipt.name or row.specialty != receipt.specialty:
            raise ApiError(409, "PROFESSIONAL_DETAILS_CHANGED", "Professional details changed after attestation.")
        evidence = db.get(ProfessionalVerificationEvidence, key)
        if evidence is None or evidence.registry_reference != payload.registry_reference:
            raise ApiError(409, "PROFESSIONAL_EVIDENCE_CHANGED", "Review the current test reference before deciding.")
        decision = db.get(ProfessionalVerificationDecision, key)
        if decision is None:
            decision = ProfessionalVerificationDecision(
                tenant_id=tenant_id, professional_id=professional_id, reviewed_by=user_id,
                decision=payload.decision, reason=payload.reason,
            )
            db.add(decision)
            audit(db, tenant_id, user_id, "test_professional_verification_decided", professional_id,
                  {"decision": payload.decision, "reason": payload.reason})
            db.flush()
        elif (decision.reviewed_by, decision.decision, decision.reason) != (user_id, payload.decision, payload.reason):
            raise ApiError(409, "ALREADY_DECIDED", "This test request already has a decision.")
        result = decision_receipt(decision)
        db.commit()
        return result

    @app.get("/api/v1/platform/professional-verification/test-pending",
             responses=SERVICE_ERRORS, include_in_schema=False)
    def pending(response: Response, user_id: Principal, db: Database) -> list[PendingProfessionalReview]:
        response.headers["Cache-Control"] = "private, no-store"
        require_professional_test(db)
        grant = verification_reviewers.c
        receipt = ProfessionalVerificationRequest.__table__
        r = receipt.c
        evidence = ProfessionalVerificationEvidence.__table__
        e = evidence.c
        decisions = ProfessionalVerificationDecision.__table__
        d = decisions.c
        affiliated = select(Membership.user_id).where(
            Membership.user_id == grant.user_id, Membership.tenant_id == r.tenant_id,
            Membership.status == "active",
        ).correlate(verification_reviewers, receipt).exists()
        visible = select(
            r.tenant_id, r.professional_id, Tenant.name.label("business_name"),
            r.name.label("professional_name"), r.specialty, r.created_at.label("submitted_at"),
            e.registry_reference,
        ).select_from(receipt).join(Tenant, Tenant.id == r.tenant_id).join(
            Professional, and_(Professional.id == r.professional_id, Professional.tenant_id == r.tenant_id),
        ).outerjoin(evidence, and_(e.tenant_id == r.tenant_id, e.professional_id == r.professional_id)
        ).outerjoin(decisions, and_(d.tenant_id == r.tenant_id, d.professional_id == r.professional_id)
        ).where(
            Tenant.status == "active", Professional.active, r.requested_by != grant.user_id, ~affiliated,
            d.tenant_id.is_(None),
            Professional.name == r.name, Professional.specialty == r.specialty,
        ).order_by(r.created_at, r.tenant_id, r.professional_id).limit(50).correlate(
            verification_reviewers,
        ).lateral("eligible_professional_requests")
        rows = db.execute(select(visible).select_from(
            verification_reviewers.outerjoin(visible, true()),
        ).where(grant.user_id == user_id).order_by(
            visible.c.submitted_at, visible.c.tenant_id, visible.c.professional_id,
        )).mappings().all()
        if not rows:
            raise ApiError(403, "PERMISSION_DENIED", "Only a platform reviewer can read test requests.")
        return [PendingProfessionalReview.model_validate(dict(row)) for row in rows if row["tenant_id"] is not None]
