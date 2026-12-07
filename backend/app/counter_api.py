"""Manage service counters without granting tenant membership or queue permissions."""
from collections import defaultdict
from typing import Annotated
from unicodedata import category, normalize
from uuid import UUID, uuid4

from fastapi import FastAPI
from pydantic import Field, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import CounterAssignment, Membership, Service, ServiceCounter
from .schemas import ApiSchema
from .staff_api import audit

OPERATIONAL = {"owner", "manager", "receptionist", "counter_staff"}


class NewCounter(ApiSchema):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    service_id: UUID


class CounterView(NewCounter):
    id: UUID
    assigned_user_ids: list[UUID]


class AssignCounter(ApiSchema):
    assigned: bool = Field(strict=True)


class CounterStaffView(ApiSchema):
    user_id: UUID
    role: str


def install_counter_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    def managers(db: Session, tenant_id: UUID, user_id: UUID, *, lock: bool = True) -> None:
        if service_role(db, tenant_id, user_id, lock=lock) not in {"owner", "manager"}:
            raise ApiError(403, "PERMISSION_DENIED", "Only business owners and managers may configure counters.")

    def not_found() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    def view(row: ServiceCounter, staff: list[UUID]) -> CounterView:
        return CounterView(id=row.id, service_id=row.service_id, name=row.name, assigned_user_ids=staff)

    @app.get("/api/v1/queue/counters", responses=SERVICE_ERRORS)
    def counters(user_id: Principal, db: Database, tenant_id: TenantSelector) -> list[CounterView]:
        managers(db, tenant_id, user_id, lock=False)
        rows = list(db.scalars(select(ServiceCounter).where(ServiceCounter.tenant_id == tenant_id)
                               .order_by(ServiceCounter.name_key, ServiceCounter.id).limit(100)))
        assignments: dict[UUID, list[UUID]] = defaultdict(list)
        if rows:
            statement = select(CounterAssignment).join(Membership, (
                (Membership.tenant_id == CounterAssignment.tenant_id)
                & (Membership.user_id == CounterAssignment.user_id)
            )).where(CounterAssignment.tenant_id == tenant_id,
                     CounterAssignment.counter_id.in_([row.id for row in rows]),
                     Membership.status == "active", Membership.role.in_(OPERATIONAL)).order_by(
                         CounterAssignment.counter_id, CounterAssignment.user_id)
            for item in db.scalars(statement):
                assignments[item.counter_id].append(item.user_id)
        return [view(row, assignments[row.id]) for row in rows]

    @app.get("/api/v1/queue/counter-staff", responses=SERVICE_ERRORS)
    def counter_staff(user_id: Principal, db: Database, tenant_id: TenantSelector) -> list[CounterStaffView]:
        managers(db, tenant_id, user_id, lock=False)
        rows = db.scalars(select(Membership).where(Membership.tenant_id == tenant_id,
            Membership.status == "active", Membership.role.in_(OPERATIONAL))
            .order_by(Membership.role, Membership.user_id).limit(100))
        return [CounterStaffView(user_id=row.user_id, role=row.role) for row in rows]

    @app.post("/api/v1/queue/counters", status_code=201, responses=SERVICE_ERRORS)
    def create_counter(payload: NewCounter, user_id: Principal, db: Database,
                       tenant_id: TenantSelector) -> CounterView:
        managers(db, tenant_id, user_id)
        label = normalize("NFKC", payload.name).strip()
        label_key = label.casefold()
        if not 1 <= len(label) <= 60 or len(label_key) > 180 or any(category(ch).startswith("C") for ch in label):
            raise ApiError(422, "INVALID_COUNTER_NAME", "Choose a printable counter name up to 60 characters.")
        service = db.scalar(select(Service.id).where(Service.id == payload.service_id,
            Service.tenant_id == tenant_id, Service.active))
        if service is None:
            raise not_found()
        if db.scalar(select(ServiceCounter.id).where(ServiceCounter.tenant_id == tenant_id,
                                                    ServiceCounter.name_key == label_key)):
            raise ApiError(409, "COUNTER_NAME_EXISTS", "A counter with this name already exists.")
        count = db.scalar(select(func.count()).select_from(ServiceCounter).where(
            ServiceCounter.tenant_id == tenant_id)) or 0
        if count >= 100:
            raise ApiError(409, "COUNTER_LIMIT", "Business counter limit reached.")
        row = ServiceCounter(id=uuid4(), tenant_id=tenant_id, service_id=service, name=label, name_key=label_key)
        db.add(row)
        audit(db, tenant_id, user_id, "counter_created", row.id, {"service_id": str(service)})
        db.commit()
        return view(row, [])

    @app.put("/api/v1/queue/counters/{counter_id}/assignments/{member_id}", responses=SERVICE_ERRORS)
    def set_assignment(counter_id: UUID, member_id: UUID, payload: AssignCounter, user_id: Principal,
                       db: Database, tenant_id: TenantSelector) -> AssignCounter:
        managers(db, tenant_id, user_id)
        counter = db.scalar(select(ServiceCounter.id).where(ServiceCounter.id == counter_id,
                                                          ServiceCounter.tenant_id == tenant_id))
        member = db.get(Membership, (tenant_id, member_id))
        if counter is None or member is None:
            raise not_found()
        previous = db.get(CounterAssignment, (tenant_id, counter_id, member_id))
        if payload.assigned:
            if member.status != "active" or member.role not in OPERATIONAL:
                raise not_found()
            if previous is None:
                count = db.scalar(select(func.count()).select_from(CounterAssignment).where(
                    CounterAssignment.tenant_id == tenant_id, CounterAssignment.counter_id == counter_id)) or 0
                if count >= 20:
                    raise ApiError(409, "COUNTER_ASSIGNMENT_LIMIT", "This counter has reached its assignment limit.")
                db.add(CounterAssignment(tenant_id=tenant_id, counter_id=counter_id, user_id=member_id))
                audit(db, tenant_id, user_id, "counter_assigned", counter_id, {"staff_id": str(member_id)})
        elif previous is not None:
            db.delete(previous)
            audit(db, tenant_id, user_id, "counter_unassigned", counter_id, {"staff_id": str(member_id)})
        db.commit()
        return payload
