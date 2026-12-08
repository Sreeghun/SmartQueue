"""Staff-only advisory preview. Never expose or reserve an applicant."""
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.orm import Session

from .appointment_waitlist_api import PATH
from .models import AppointmentOffer, ScheduleSlot, Service, Tenant
from .schemas import ApiSchema

HISTORY_LIMIT = 100


class OfferPreview(ApiSchema):
    status: Literal["eligible", "empty", "unavailable"]
    expired_offers: int
    other_closed_offers: int
    history_capped: bool


def preview_offer(db: Session, tenant_id: UUID, actor_id: UUID, slot_id: UUID,
                  *, now: datetime | None = None) -> OfferPreview:
    from .appointment_offers import next_eligible_entry, offer_slot_available
    from .main import ApiError, service_role

    if service_role(db, tenant_id, actor_id, lock=False) not in {"owner", "manager", "receptionist"}:
        raise ApiError(403, "PERMISSION_DENIED", "Only appointment staff may preview an offer.")
    slot = db.scalar(select(ScheduleSlot).where(ScheduleSlot.tenant_id == tenant_id, ScheduleSlot.id == slot_id))
    if slot is None:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
    tenant = db.get(Tenant, tenant_id)
    service = db.scalar(select(Service).where(Service.tenant_id == tenant_id, Service.id == slot.service_id))
    if tenant is None or service is None:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
    now = now or datetime.now(UTC)
    # Bounded history of unusable offers for this slot only. No customer data leaves the server.
    history = db.execute(select(AppointmentOffer.status, AppointmentOffer.expires_at).where(
        AppointmentOffer.tenant_id == tenant_id, AppointmentOffer.slot_id == slot_id,
        (AppointmentOffer.status != "offered") | (AppointmentOffer.expires_at <= now),
    ).order_by(AppointmentOffer.created_at.desc(), AppointmentOffer.id.desc()).limit(HISTORY_LIMIT + 1)).all()
    expired = sum(status == "expired" or (status == "offered" and expires <= now)
                  for status, expires in history[:HISTORY_LIMIT])
    status: Literal["eligible", "empty", "unavailable"] = "unavailable"
    if offer_slot_available(db, tenant_id, slot, tenant, service, now):
        status = "eligible" if next_eligible_entry(db, tenant_id, slot, tenant, service, now) is not None else "empty"
    return OfferPreview(status=status, expired_offers=expired,
                        other_closed_offers=min(len(history), HISTORY_LIMIT) - expired,
                        history_capped=len(history) > HISTORY_LIMIT)


def install_offer_preview_route(app: FastAPI) -> None:
    from .main import Database, Principal, SERVICE_ERRORS, TenantSelector

    @app.get(PATH + "/staff/offers/preview", responses=SERVICE_ERRORS)
    def staff_offer_preview(slot_id: UUID, user_id: Principal, db: Database, tenant_id: TenantSelector) -> OfferPreview:
        return preview_offer(db, tenant_id, user_id, slot_id)
