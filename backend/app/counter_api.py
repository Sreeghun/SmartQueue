"""Manage service counters without granting tenant membership or queue permissions."""
from collections import defaultdict
from datetime import datetime
from typing import Annotated
from unicodedata import category, normalize
from uuid import UUID, uuid4

from fastapi import Depends, FastAPI, Header, Request, Response
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import Field, SecretStr, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .counter_assignment_step_up import (
    counter_assignment_binding, counter_assignment_step_up_enabled, counter_assignment_test_service,
)
from .models import (
    CounterAssignment, LiveQueueSession, LiveQueueToken, Membership, ScheduleBooking, ScheduleSlot,
    Service, ServiceCounter,
)
from .privileged_mfa_store import PostgreSQLStepUpTransaction
from .privileged_step_up import Binding, Transaction
from .schemas import ApiSchema, UtcTimestamp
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


class AssignmentApproval(ApiSchema):
    code: SecretStr


class AssignmentGrant(ApiSchema):
    grant: str
    expires_at: UtcTimestamp


class CounterStaffView(ApiSchema):
    user_id: UUID
    role: str


class StationToken(ApiSchema):
    id: UUID
    number: int
    version: int


class StationBooking(StationToken):
    status: str
    starts_at: datetime
    call_repeated: bool
    call_held: bool
    expected_end: UtcTimestamp | None = Field(default=None, exclude_if=lambda value: value is None)


class AssignedStation(ApiSchema):
    id: UUID
    name: str
    service: str
    session_id: UUID | None
    session_status: str | None
    waiting: int
    next_token: StationToken | None
    active: StationBooking | None


def install_counter_routes(app: FastAPI) -> None:
    from .main import (
        BEARER, ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, access_session, browser_access, service_role,
    )

    Credentials = Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER)]

    def bind_assignment(request: Request, db: Session, credentials: Credentials, user_id: UUID,
                        tenant_id: UUID, counter_id: UUID, member_id: UUID) -> Binding:
        session = browser_access(request, db) if credentials is None else access_session(
            db, request.app.state.secret, credentials.credentials,
        )
        if session is None or session.user_id != user_id:
            raise ApiError(401, "INVALID_SESSION", "Authentication credentials are invalid or expired.")
        return counter_assignment_binding(user_id, session.id, tenant_id, counter_id, member_id)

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

    @app.get("/api/v1/queue/my-counters", responses=SERVICE_ERRORS)
    def my_counters(user_id: Principal, db: Database, tenant_id: TenantSelector) -> list[AssignedStation]:
        if service_role(db, tenant_id, user_id, lock=False) not in OPERATIONAL:
            raise ApiError(403, "PERMISSION_DENIED", "Only assigned staff may use the station workspace.")
        # Keep projections and assignment checks in the same read statement. Never load customer fields.
        queued = (LiveQueueToken.tenant_id == tenant_id, LiveQueueToken.session_id == LiveQueueSession.id,
                  LiveQueueToken.status == "waiting")
        first = select(LiveQueueToken.id).where(*queued).order_by(
            LiveQueueToken.priority_pending.desc(), LiveQueueToken.queue_order, LiveQueueToken.token_number).limit(1)
        total = select(func.count()).select_from(LiveQueueToken).where(*queued)
        statement = select(ServiceCounter.id, ServiceCounter.name, Service.name.label("service_name"),
            LiveQueueSession.id.label("session_id"), LiveQueueSession.status.label("session_status"),
            total.correlate(LiveQueueSession).scalar_subquery().label("waiting"),
            LiveQueueToken.id.label("token_id"), LiveQueueToken.token_number.label("token_number"),
            LiveQueueToken.version.label("token_version"), ScheduleBooking.id.label("booking_id"),
            ScheduleBooking.token_number.label("booking_number"), ScheduleBooking.version.label("booking_version"),
            ScheduleBooking.status.label("booking_status"), ScheduleBooking.call_repeated, ScheduleBooking.call_held, ScheduleBooking.expected_end,
            ScheduleSlot.starts_at.label("starts_at")
        ).join(CounterAssignment, (CounterAssignment.tenant_id == tenant_id)
               & (CounterAssignment.counter_id == ServiceCounter.id) & (CounterAssignment.user_id == user_id)
        ).join(Membership, (Membership.tenant_id == tenant_id) & (Membership.user_id == user_id)
               & (Membership.status == "active") & Membership.role.in_(OPERATIONAL)
        ).join(Service, (Service.tenant_id == tenant_id) & (Service.id == ServiceCounter.service_id)
        ).outerjoin(LiveQueueSession, (LiveQueueSession.tenant_id == tenant_id)
                    & (LiveQueueSession.service_id == Service.id) & LiveQueueSession.status.in_(("open", "paused"))
        ).outerjoin(LiveQueueToken, LiveQueueToken.id == first.correlate(LiveQueueSession).scalar_subquery()
        ).outerjoin(ScheduleBooking, (ScheduleBooking.tenant_id == tenant_id)
                    & (ScheduleBooking.counter_id == ServiceCounter.id)
                    & ScheduleBooking.status.in_(("checked_in", "serving"))
        ).outerjoin(ScheduleSlot, (ScheduleSlot.tenant_id == tenant_id) & (ScheduleSlot.id == ScheduleBooking.slot_id)
        ).where(ServiceCounter.tenant_id == tenant_id).order_by(ServiceCounter.name_key, ServiceCounter.id).limit(100)
        return [AssignedStation(id=r.id, name=r.name, service=r.service_name, session_id=r.session_id,
                    session_status=r.session_status, waiting=r.waiting,
                    next_token=StationToken(id=r.token_id, number=r.token_number, version=r.token_version)
                        if r.token_id is not None else None,
                    active=StationBooking(id=r.booking_id, number=r.booking_number,
                        version=r.booking_version, status=r.booking_status, starts_at=r.starts_at,
                        call_repeated=r.call_repeated, call_held=r.call_held, expected_end=r.expected_end)
                        if r.booking_id is not None else None)
                for r in db.execute(statement)]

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

    def require_assignment_target(db: Session, tenant_id: UUID, counter_id: UUID, member_id: UUID,
                                  *, assigned: bool) -> None:
        counter = db.scalar(select(ServiceCounter.id).where(ServiceCounter.id == counter_id,
                                                            ServiceCounter.tenant_id == tenant_id))
        member = db.get(Membership, (tenant_id, member_id))
        if counter is None or member is None or (assigned and (
            member.status != "active" or member.role not in OPERATIONAL
        )):
            raise not_found()

    def update_assignment(db: Session, tenant_id: UUID, user_id: UUID, counter_id: UUID, member_id: UUID,
                          *, assigned: bool) -> None:
        require_assignment_target(db, tenant_id, counter_id, member_id, assigned=assigned)
        previous = db.get(CounterAssignment, (tenant_id, counter_id, member_id))
        if assigned and previous is None:
            count = db.scalar(select(func.count()).select_from(CounterAssignment).where(
                CounterAssignment.tenant_id == tenant_id, CounterAssignment.counter_id == counter_id)) or 0
            if count >= 20:
                raise ApiError(409, "COUNTER_ASSIGNMENT_LIMIT", "This counter has reached its assignment limit.")
            db.add(CounterAssignment(tenant_id=tenant_id, counter_id=counter_id, user_id=member_id))
            audit(db, tenant_id, user_id, "counter_assigned", counter_id, {"staff_id": str(member_id)})
        elif not assigned and previous is not None:
            db.delete(previous)
            audit(db, tenant_id, user_id, "counter_unassigned", counter_id, {"staff_id": str(member_id)})

    @app.post("/api/v1/queue/counters/{counter_id}/assignments/{member_id}/step-up",
              responses=SERVICE_ERRORS, include_in_schema=False)
    def issue_assignment_approval(counter_id: UUID, member_id: UUID, request: Request, response: Response,
                                  payload: AssignmentApproval, user_id: Principal, db: Database,
                                  tenant_id: TenantSelector, credentials: Credentials) -> AssignmentGrant:
        if not counter_assignment_step_up_enabled():
            raise not_found()
        response.headers["Cache-Control"] = "private, no-store"
        service = counter_assignment_test_service(request.app.state.engine)
        if service_role(db, tenant_id, user_id, lock=False) != "owner":
            raise ApiError(403, "STAFF_STEP_UP_DENIED", "Counter assignment approval denied.")
        require_assignment_target(db, tenant_id, counter_id, member_id, assigned=True)
        binding = bind_assignment(request, db, credentials, user_id, tenant_id, counter_id, member_id)
        db.rollback()
        grant = service.issue(binding, payload.code.get_secret_value())
        if grant is None:
            raise ApiError(403, "STAFF_STEP_UP_DENIED", "Counter assignment approval denied.")
        return AssignmentGrant(grant=grant.token, expires_at=grant.expires_at)

    @app.put("/api/v1/queue/counters/{counter_id}/assignments/{member_id}", responses=SERVICE_ERRORS)
    def set_assignment(counter_id: UUID, member_id: UUID, payload: AssignCounter, request: Request, response: Response,
                       user_id: Principal, db: Database, tenant_id: TenantSelector, credentials: Credentials,
                       grant: Annotated[str | None, Header(alias="X-Winterfell-Staff-Approval")] = None
                       ) -> AssignCounter:
        if payload.assigned and counter_assignment_step_up_enabled():
            response.headers["Cache-Control"] = "private, no-store"
            service = counter_assignment_test_service(request.app.state.engine)
            if grant is None:
                raise ApiError(403, "STAFF_STEP_UP_REQUIRED", "Fresh authenticator approval is required.")
            binding = bind_assignment(request, db, credentials, user_id, tenant_id, counter_id, member_id)
            db.rollback()

            def effect(tx: Transaction) -> None:
                assert isinstance(tx, PostgreSQLStepUpTransaction)
                connection, scope = tx.effect_context()
                with Session(bind=connection, join_transaction_mode="rollback_only") as work:
                    # The store holds the exclusive tenant lock and has rechecked
                    # the owner and session before this effect.
                    update_assignment(work, scope.tenant_id, scope.user_id, counter_id, member_id, assigned=True)
                    work.flush()

            if not service.consume(binding, grant, effect):
                raise ApiError(403, "STAFF_STEP_UP_DENIED", "Counter assignment approval denied.")
        else:
            managers(db, tenant_id, user_id)
            update_assignment(db, tenant_id, user_id, counter_id, member_id, assigned=payload.assigned)
            db.commit()
        return payload
