"""Owner-only intake. It does not perform approval or affect business visibility."""

from datetime import datetime
from typing import Literal
from uuid import UUID

import sqlalchemy as sa
from fastapi import FastAPI, Response
from pydantic import field_validator

from app.business_verification import verification_requests
from app.models import Tenant
from app.schemas import ApiSchema
from app.staff_api import audit


class SubmitRequest(ApiSchema):
    attested: Literal[True]

    @field_validator("attested", mode="before")
    @classmethod
    def explicit_attestation(cls, value: object) -> object:
        if value is not True:
            raise ValueError("Explicit business attestation is required.")
        return value


class VerificationStatus(ApiSchema):
    status: Literal["not_requested", "requested"]
    submitted_at: datetime | None = None


def install_business_verification_routes(app: FastAPI) -> None:
    from app.main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    path = "/api/v1/business-verification/request"

    def owner(db: Database, tenant: UUID, user: UUID, *, lock: bool) -> None:
        if service_role(db, tenant, user, lock=lock) != "owner":
            raise ApiError(403, "PERMISSION_DENIED", "Only a business owner can request verification.")

    def current(db: Database, tenant: UUID) -> datetime | None:
        return db.scalar(sa.select(verification_requests.c.submitted_at).where(
            verification_requests.c.tenant_id == tenant,
        ))

    @app.get(path, responses=SERVICE_ERRORS)
    def status(response: Response, user_id: Principal, db: Database, tenant: TenantSelector) -> VerificationStatus:
        response.headers["Cache-Control"] = "no-store, private"
        owner(db, tenant, user_id, lock=False)
        at = current(db, tenant)
        return VerificationStatus(status="requested" if at is not None else "not_requested", submitted_at=at)

    @app.post(path, responses=SERVICE_ERRORS)
    def submit(
        payload: SubmitRequest, response: Response, user_id: Principal, db: Database, tenant: TenantSelector,
    ) -> VerificationStatus:
        response.headers["Cache-Control"] = "no-store, private"
        owner(db, tenant, user_id, lock=True)
        at = current(db, tenant)
        if at is None:
            business = db.get(Tenant, tenant)
            assert business is not None  # The active business row is locked by service_role.
            at = db.scalar(sa.insert(verification_requests).values(
                tenant_id=tenant, requested_by=user_id, business_name=business.name,
                business_slug=business.slug, business_category=business.category,
            ).returning(verification_requests.c.submitted_at))
            audit(db, tenant, user_id, "business_verification_requested", tenant, {})
            assert at is not None
        db.commit()
        return VerificationStatus(status="requested", submitted_at=at)
