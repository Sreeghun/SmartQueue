"""Bounded local waitlist reoffer sweeps; never book or contact customers."""
import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import and_, or_, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, aliased
from sqlalchemy.sql import Select

from .appointment_offers import REOFFER_RETRY_MINUTES, REOFFER_ROLES, stage_appointment_reoffer
from .models import AppointmentOffer, Membership, ScheduleSlot, Tenant

log = logging.getLogger(__name__)
BATCH_SIZE = 4


def due_reoffers(now: datetime, after: UUID | None = None) -> Select[tuple[UUID, UUID, UUID]]:
    """Advisory selection only. The existing transaction rechecks all authority and eligibility."""
    newer = aliased(AppointmentOffer)
    superseded = select(newer.id).where(
        newer.tenant_id == AppointmentOffer.tenant_id,
        newer.slot_id == AppointmentOffer.slot_id,
        or_(newer.created_at > AppointmentOffer.created_at,
            and_(newer.created_at == AppointmentOffer.created_at, newer.id > AppointmentOffer.id)),
    ).correlate(AppointmentOffer).exists()
    query = select(AppointmentOffer.id, AppointmentOffer.tenant_id, AppointmentOffer.created_by).join(
        Tenant, Tenant.id == AppointmentOffer.tenant_id,
    ).join(Membership, and_(Membership.tenant_id == AppointmentOffer.tenant_id,
                            Membership.user_id == AppointmentOffer.created_by)).join(
        ScheduleSlot, and_(ScheduleSlot.tenant_id == AppointmentOffer.tenant_id,
                          ScheduleSlot.id == AppointmentOffer.slot_id,
                          ScheduleSlot.service_id == AppointmentOffer.service_id),
    ).where(
        AppointmentOffer.auto_reoffer,
        AppointmentOffer.expires_at > now - timedelta(minutes=REOFFER_RETRY_MINUTES),
        or_(AppointmentOffer.status.in_(("declined", "expired")),
            and_(AppointmentOffer.status == "offered", AppointmentOffer.expires_at <= now)),
        Tenant.status == "active", Membership.status == "active", Membership.role.in_(REOFFER_ROLES),
        ScheduleSlot.starts_at > now, ScheduleSlot.published, ScheduleSlot.allocation == "appointment",
        ~superseded,
    )
    if after is not None:
        query = query.where(AppointmentOffer.id > after)
    return query.order_by(AppointmentOffer.id).limit(BATCH_SIZE)


def sweep_due_reoffers(engine: Engine, after: UUID | None = None) -> UUID | None:
    """Advance a rotating cursor even when entries have no eligible successor.

    Each attempt owns a short fresh transaction. Multiple processes may inspect
    the same predecessor; existing tenant/customer locks and digest replay
    protection serialize issuance. No failed attempt commits partial work.
    """
    from .main import ApiError

    with Session(engine) as db:
        db.execute(text("SET LOCAL statement_timeout = '5s'"))
        due = list(db.execute(due_reoffers(datetime.now(UTC), after)))
    for prior_id, tenant_id, actor_id in due:
        try:
            with Session(engine) as db, db.begin():
                db.execute(text("SET LOCAL lock_timeout = '2s'"))
                db.execute(text("SET LOCAL statement_timeout = '5s'"))
                stage_appointment_reoffer(db, tenant_id, actor_id, prior_id)
        except ApiError as error:
            # Authority can change after advisory selection; a concurrent update
            # can also invalidate eligibility. Never retry within the transaction.
            if error.status not in (403, 404, 409):
                log.warning("Waitlist reoffer attempt unavailable")
        except SQLAlchemyError:
            log.warning("Waitlist reoffer transaction unavailable; will revisit")
    # Wrap after a short page so older, currently ineligible entries cannot
    # permanently block newer ones. No persistent queue or schema changes.
    return due[-1][0] if len(due) == BATCH_SIZE else None
