"""Owner-only service mode transitions; preserve previously allocated capacity."""
from datetime import UTC, datetime
from uuid import UUID

from fastapi import FastAPI
from pydantic import Field
from sqlalchemy import and_, exists, select
from sqlalchemy.orm import Session

from .appointment_offers import revoke_service_offers
from .counter_api import OPERATIONAL
from .live_queue_api import ACTIVE_STATES
from .models import (
    CounterAssignment, LiveQueueSession, Membership, Professional, ScheduleBooking, ScheduleSlot, Service, ServiceCounter,
)
from .schedule_api import RELEASED
from .schemas import ApiSchema, ServiceMode, ServicePriceMinor, ServiceResponse
from .staff_api import audit


class ChangeServiceMode(ApiSchema):
    mode: ServiceMode
    expected_version: int = Field(ge=1, le=2147483647, strict=True)


class ChangeServicePrice(ApiSchema):
    price_minor: ServicePriceMinor | None
    expected_version: int = Field(ge=1, le=2147483647, strict=True)


def _has_reserve(db: Session, service: Service, now: datetime) -> bool:
    free_slot = (select(ScheduleSlot.id)
        .join(Professional, and_(Professional.id == ScheduleSlot.professional_id,
                                 Professional.tenant_id == ScheduleSlot.tenant_id))
        .where(ScheduleSlot.tenant_id == service.tenant_id, ScheduleSlot.service_id == service.id,
               ScheduleSlot.allocation == "walk_in", ScheduleSlot.starts_at > now, Professional.active,
               ~exists().where(ScheduleBooking.tenant_id == ScheduleSlot.tenant_id,
                               ScheduleBooking.slot_id == ScheduleSlot.id,
                               ScheduleBooking.status.not_in(RELEASED))))
    return bool(db.scalar(select(free_slot.exists())))


def _has_counter(db: Session, service: Service) -> bool:
    # Counters themselves have no active flag; active operational assignment is authoritative.
    staffed_counter = (select(ServiceCounter.id)
        .join(CounterAssignment, and_(CounterAssignment.counter_id == ServiceCounter.id,
                                      CounterAssignment.tenant_id == ServiceCounter.tenant_id))
        .join(Membership, and_(Membership.user_id == CounterAssignment.user_id,
                              Membership.tenant_id == CounterAssignment.tenant_id))
        .where(ServiceCounter.tenant_id == service.tenant_id, ServiceCounter.service_id == service.id,
               Membership.status == "active", Membership.role.in_(OPERATIONAL)))
    return bool(db.scalar(select(staffed_counter.exists())))


def install_service_mode_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    @app.patch("/api/v1/services/{service_id}/price", responses=SERVICE_ERRORS)
    def update_service_price(service_id: UUID, payload: ChangeServicePrice, user_id: Principal,
                             db: Database, tenant_id: TenantSelector) -> ServiceResponse:
        if service_role(db, tenant_id, user_id) not in {"owner", "manager"}:
            raise ApiError(403, "PERMISSION_DENIED", "Only owners and managers may change a service price.")
        service = db.scalar(select(Service).where(Service.id == service_id, Service.tenant_id == tenant_id))
        if service is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if service.price_version != payload.expected_version:
            raise ApiError(409, "STALE_VERSION", "Refresh the service before retrying.")
        if not service.active:
            raise ApiError(409, "SERVICE_INACTIVE", "Only active services may change price.")
        if service.price_minor == payload.price_minor:
            return ServiceResponse.model_validate(service)
        previous = service.price_minor
        service.price_minor = payload.price_minor
        service.price_version += 1
        audit(db, tenant_id, user_id, "service_price_changed", service.id, {
            "from_minor": previous, "to_minor": service.price_minor, "currency": "INR",
            "version": service.price_version,
        })
        result = ServiceResponse.model_validate(service)
        db.commit()
        return result

    @app.patch("/api/v1/services/{service_id}/mode", responses=SERVICE_ERRORS)
    def update_service_mode(service_id: UUID, payload: ChangeServiceMode, user_id: Principal,
                            db: Database, tenant_id: TenantSelector) -> ServiceResponse:
        # Serialize against booking, session and role/assignment changes.
        if service_role(db, tenant_id, user_id, lock=True) != "owner":
            raise ApiError(403, "PERMISSION_DENIED", "Only owners may change a service mode.")
        service = db.scalar(select(Service).where(Service.id == service_id, Service.tenant_id == tenant_id))
        if service is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        if service.mode_version != payload.expected_version:
            raise ApiError(409, "STALE_VERSION", "Refresh the service before retrying.")
        if service.mode == payload.mode:
            return ServiceResponse.model_validate(service)
        if not service.active:
            raise ApiError(409, "SERVICE_INACTIVE", "Only active services may change mode.")
        if payload.mode == "appointment_only" and db.scalar(select(exists().where(
            LiveQueueSession.tenant_id == tenant_id, LiveQueueSession.service_id == service_id,
            LiveQueueSession.status.in_(ACTIVE_STATES),
        ))):
            raise ApiError(409, "QUEUE_SESSION_EXISTS", "Close this service's open or paused queue first.")
        if payload.mode == "queue_only":
            if not _has_reserve(db, service, datetime.now(UTC)):
                raise ApiError(409, "QUEUE_MODE_NEEDS_RESERVE", "Set up an available future walk-in reserve first.")
            if not _has_counter(db, service):
                raise ApiError(409, "QUEUE_MODE_NEEDS_COUNTER", "Assign active staff to a counter for this service first.")
        previous = service.mode
        if payload.mode == "queue_only":
            revoke_service_offers(db, tenant_id, service_id)
        service.mode = payload.mode
        service.mode_version += 1
        audit(db, tenant_id, user_id, "service_mode_changed", service_id, {
            "from": previous, "to": service.mode, "version": service.mode_version,
        })
        result = ServiceResponse.model_validate(service)
        db.commit()
        return result
