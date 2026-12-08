"""Owner-managed appointment grace periods; no automatic booking changes."""
from typing import Annotated
from uuid import UUID

from fastapi import FastAPI, Response
from pydantic import Field
from sqlalchemy import CheckConstraint, ForeignKey
from sqlalchemy.orm import Mapped, Session, mapped_column

from .models import Base
from .schemas import ApiSchema
from .staff_api import audit

PATH = "/api/v1/schedule/appointment-queue-policy"
DEFAULT_ARRIVAL_GRACE = 10
DEFAULT_BUSINESS_GRACE = 10
ArrivalGrace = Annotated[int, Field(strict=True, ge=5, le=120)]
BusinessGrace = Annotated[int, Field(strict=True, ge=10, le=120)]


class AppointmentQueuePolicy(Base):
    __tablename__ = "appointment_queue_policies"
    __table_args__ = (
        CheckConstraint("arrival_grace_minutes BETWEEN 5 AND 120", name="ck_queue_policy_arrival_grace"),
        CheckConstraint("business_recovery_grace_minutes BETWEEN 10 AND 120", name="ck_queue_policy_business_grace"),
        CheckConstraint("version >= 1", name="ck_queue_policy_version"),
    )
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True)
    arrival_grace_minutes: Mapped[int] = mapped_column()
    business_recovery_grace_minutes: Mapped[int] = mapped_column()
    version: Mapped[int] = mapped_column()


class QueuePolicyView(ApiSchema):
    arrival_grace_minutes: ArrivalGrace = DEFAULT_ARRIVAL_GRACE
    business_recovery_grace_minutes: BusinessGrace = DEFAULT_BUSINESS_GRACE
    version: int = 1


class UpdateQueuePolicy(ApiSchema):
    arrival_grace_minutes: ArrivalGrace
    business_recovery_grace_minutes: BusinessGrace
    expected_version: int = Field(strict=True, ge=1, le=2_147_483_647)


def appointment_queue_policy(db: Session, tenant_id: UUID) -> QueuePolicyView:
    policy = db.get(AppointmentQueuePolicy, tenant_id)
    if policy is None:
        return QueuePolicyView()
    return QueuePolicyView(arrival_grace_minutes=policy.arrival_grace_minutes,
                           business_recovery_grace_minutes=policy.business_recovery_grace_minutes,
                           version=policy.version)


def install_appointment_queue_policy_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    def authorize(db: Session, tenant_id: UUID, user_id: UUID, *, lock: bool) -> None:
        if service_role(db, tenant_id, user_id, lock=lock) not in {"owner", "manager"}:
            raise ApiError(403, "PERMISSION_DENIED", "Only owners and managers may configure appointment grace.")

    @app.get(PATH, responses=SERVICE_ERRORS)
    def get_queue_policy(user_id: Principal, db: Database,
                         tenant_id: TenantSelector, response: Response) -> QueuePolicyView:
        authorize(db, tenant_id, user_id, lock=False)
        response.headers["Cache-Control"] = "no-store"
        return appointment_queue_policy(db, tenant_id)

    @app.put(PATH, responses=SERVICE_ERRORS)
    def put_queue_policy(payload: UpdateQueuePolicy, user_id: Principal, db: Database,
                         tenant_id: TenantSelector, response: Response) -> QueuePolicyView:
        # This tenant lock is also held by staff booking transitions, including no-show.
        authorize(db, tenant_id, user_id, lock=True)
        response.headers["Cache-Control"] = "no-store"
        current = appointment_queue_policy(db, tenant_id)
        if payload.expected_version != current.version:
            raise ApiError(409, "STALE_VERSION", "Refresh the appointment grace policy before saving again.")
        if (payload.arrival_grace_minutes, payload.business_recovery_grace_minutes) == (
            current.arrival_grace_minutes, current.business_recovery_grace_minutes,
        ):
            return current
        updated = QueuePolicyView(arrival_grace_minutes=payload.arrival_grace_minutes,
                                  business_recovery_grace_minutes=payload.business_recovery_grace_minutes,
                                  version=current.version + 1)
        row = db.get(AppointmentQueuePolicy, tenant_id)
        if row is None:
            db.add(AppointmentQueuePolicy(tenant_id=tenant_id, **updated.model_dump()))
        else:
            row.arrival_grace_minutes = updated.arrival_grace_minutes
            row.business_recovery_grace_minutes = updated.business_recovery_grace_minutes
            row.version = updated.version
        audit(db, tenant_id, user_id, "appointment_queue_policy_updated", tenant_id,
              {"before": current.model_dump(), "after": updated.model_dump()})
        db.commit()
        return updated
