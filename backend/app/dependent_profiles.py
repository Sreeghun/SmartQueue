"""Account-private dependent names. These routes do not expose contact or clinical data."""
import hashlib
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, Response
from pydantic import StringConstraints, field_validator
from sqlalchemy import func, select

from .models import DependentProfile
from .schemas import ApiSchema


class DependentView(ApiSchema):
    id: UUID
    name: str


class DependentList(ApiSchema):
    items: list[DependentView]


class CreateDependent(ApiSchema):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    confirm_authority: Literal[True]

    @field_validator("confirm_authority", mode="before")
    @classmethod
    def exact_consent(cls, value: object) -> object:
        if value is not True:
            raise ValueError("Explicit authority confirmation is required.")
        return value

    @field_validator("name")
    @classmethod
    def plain_name(cls, value: str) -> str:
        if any(not char.isprintable() for char in value):
            raise ValueError("Use printable characters only.")
        return value


def customer_booking_lock(user_id: UUID) -> str:
    return hashlib.sha256(f"customer-booking:{user_id}".encode()).hexdigest()


def install_dependent_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, advisory_lock

    @app.get("/api/v1/account/dependents", responses=SERVICE_ERRORS)
    def list_dependents(user_id: Principal, db: Database) -> DependentList:
        rows = db.scalars(select(DependentProfile).where(
            DependentProfile.owner_id == user_id, DependentProfile.archived_at.is_(None),
        ).order_by(DependentProfile.name, DependentProfile.id).limit(10))
        return DependentList(items=[DependentView(id=row.id, name=row.name) for row in rows])

    @app.post("/api/v1/account/dependents", status_code=201, responses=SERVICE_ERRORS)
    def create_dependent(payload: CreateDependent, user_id: Principal, db: Database) -> DependentView:
        advisory_lock(db, [customer_booking_lock(user_id)])
        count = db.scalar(select(func.count()).select_from(DependentProfile).where(
            DependentProfile.owner_id == user_id, DependentProfile.archived_at.is_(None)))
        if count is not None and count >= 10:
            raise ApiError(409, "DEPENDENT_LIMIT", "At most ten active dependent profiles can be saved.")
        row = DependentProfile(id=uuid4(), owner_id=user_id, name=payload.name)
        db.add(row)
        db.commit()
        return DependentView(id=row.id, name=row.name)

    @app.delete("/api/v1/account/dependents/{dependent_id}", status_code=204, responses=SERVICE_ERRORS)
    def archive_dependent(dependent_id: UUID, user_id: Principal, db: Database) -> Response:
        advisory_lock(db, [customer_booking_lock(user_id)])
        row = db.get(DependentProfile, dependent_id)
        if row is None or row.owner_id != user_id:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if row.archived_at is None:
            row.archived_at = datetime.now(UTC)
            db.commit()
        return Response(status_code=204)
