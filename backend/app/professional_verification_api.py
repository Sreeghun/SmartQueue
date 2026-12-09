"""Local synthetic owner intake only; no evidence uploads or verification badges."""

import os
from typing import Literal
from uuid import UUID

from fastapi import FastAPI, Response
from sqlalchemy import Engine, select

from .business_verification_api import SubmitRequest
from .models import Professional, ProfessionalVerificationRequest
from .schemas import ApiSchema, UtcTimestamp
from .staff_api import audit


class ProfessionalVerificationStatus(ApiSchema):
    status: Literal["not_requested", "requested", "details_changed"]
    submitted_at: UtcTimestamp | None = None


def install_professional_verification_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    path = "/api/v1/professionals/{professional_id}/test-verification-request"

    def load(db: Database, tenant: UUID, user: UUID, professional_id: UUID, *, lock: bool) -> Professional:
        bind = db.get_bind()
        if (os.environ.get("SMARTQUEUE_ENV") != "test"
                or os.environ.get("SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION") != "true"
                or not isinstance(bind, Engine) or bind.url.drivername != "postgresql+psycopg"
                or bind.url.host != "127.0.0.1" or bind.url.database != "smartqueue_test" or bind.url.query):
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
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
