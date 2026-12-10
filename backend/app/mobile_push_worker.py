"""Opt-in Expo transport. Alerts are hints only; never retry an ambiguous send."""
import logging
import os
from datetime import UTC, datetime
from uuid import UUID

import httpx2
from cryptography.fernet import InvalidToken
from sqlalchemy import and_, delete, or_, select, tuple_
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from .mobile_push import push_cipher, push_configured
from .models import (
    AccessSession, AppointmentOffer, MobilePushAlert, MobilePushRegistration, RescheduleProposal,
    ScheduleBooking, Tenant,
)

log = logging.getLogger(__name__)
EXPO_URL = "https://exp.host/--/api/v2/push/send"
BATCH_SIZE = 4


def build_payload(address: str, ttl: int) -> dict[str, str | int]:
    # No person, business, service, time, or booking identifier leaves our API.
    return {"to": address, "title": "WINTERFELL", "body": "You have a new update. Open WINTERFELL to view it.",
            "channelId": "appointment-updates", "ttl": ttl}


def dispatch_push(engine: Engine, secret: bytes) -> None:
    if not push_configured():
        return
    authorization = "Bearer " + os.environ["SMARTQUEUE_EXPO_PUSH_ACCESS_TOKEN"].strip()
    now = datetime.now(UTC)
    offer_active = select(AppointmentOffer.id).join(Tenant, Tenant.id == AppointmentOffer.tenant_id).where(
        AppointmentOffer.id == MobilePushAlert.source_id, AppointmentOffer.customer_id == AccessSession.user_id,
        AppointmentOffer.status == "offered", AppointmentOffer.expires_at > now, Tenant.status == "active",
    ).correlate(MobilePushAlert, AccessSession).exists()
    proposal_active = select(RescheduleProposal.id).join(
        ScheduleBooking, ScheduleBooking.id == RescheduleProposal.booking_id,
    ).join(Tenant, Tenant.id == RescheduleProposal.tenant_id).where(
        RescheduleProposal.id == MobilePushAlert.source_id, RescheduleProposal.customer_id == AccessSession.user_id,
        RescheduleProposal.status == "pending", RescheduleProposal.expires_at > now,
        ScheduleBooking.status == "confirmed", ScheduleBooking.version == RescheduleProposal.booking_version,
        Tenant.status == "active",
    ).correlate(MobilePushAlert, AccessSession).exists()
    # Claim before the HTTPS request. A shutdown or ambiguous provider response
    # can drop a hint, but never delays booking or causes an automatic duplicate.
    with Session(engine) as db, db.begin():
        expired_devices = select(MobilePushRegistration.session_id).join(
            AccessSession, AccessSession.id == MobilePushRegistration.session_id,
        ).where(AccessSession.expires_at <= now).limit(50)
        db.execute(delete(MobilePushRegistration).where(MobilePushRegistration.session_id.in_(expired_devices)))
        expired_alerts = select(MobilePushAlert.session_id, MobilePushAlert.kind, MobilePushAlert.source_id).where(
            MobilePushAlert.expires_at <= now,
        ).limit(100)
        db.execute(delete(MobilePushAlert).where(
            tuple_(MobilePushAlert.session_id, MobilePushAlert.kind, MobilePushAlert.source_id).in_(expired_alerts),
        ))
        rows = db.scalars(select(MobilePushAlert).join(
            AccessSession, AccessSession.id == MobilePushAlert.session_id,
        ).where(
            MobilePushAlert.claimed_at.is_(None), MobilePushAlert.expires_at > now, AccessSession.expires_at > now,
            or_(and_(MobilePushAlert.kind == "waitlist", offer_active),
                and_(MobilePushAlert.kind == "proposal", proposal_active)),
        ).order_by(MobilePushAlert.expires_at).limit(BATCH_SIZE).with_for_update(
            of=MobilePushAlert, skip_locked=True,
        )).all()
        keys = [(row.session_id, row.kind, row.source_id) for row in rows]
        for row in rows:
            row.claimed_at = now
    for key in keys:
        _deliver(engine, secret, authorization, key)


def _deliver(engine: Engine, secret: bytes, authorization: str, key: tuple[UUID, str, UUID]) -> None:
    with Session(engine) as db:
        row = db.get(MobilePushAlert, key)
        registration = db.get(MobilePushRegistration, key[0])
        access = db.get(AccessSession, key[0])
        if not row or not registration or not access:
            return
        ttl = int((min(row.expires_at, access.expires_at) - datetime.now(UTC)).total_seconds())
        if ttl < 1:
            return
        ciphertext = registration.address_ciphertext
    try:
        address = push_cipher(secret).decrypt(ciphertext.encode()).decode()
        response = httpx2.post(EXPO_URL, json=build_payload(address, ttl),
                              headers={"Authorization": authorization}, timeout=4.0, follow_redirects=False)
        response.raise_for_status()
        ticket = response.json().get("data")
        if not isinstance(ticket, dict) or ticket.get("status") != "ok":
            if isinstance(ticket, dict) and isinstance(ticket.get("details"), dict):
                if ticket["details"].get("error") == "DeviceNotRegistered":
                    with Session(engine) as db, db.begin():
                        db.execute(delete(MobilePushRegistration).where(
                            MobilePushRegistration.session_id == key[0],
                            MobilePushRegistration.address_ciphertext == ciphertext,
                        ))
                    return
            log.warning("Push provider rejected an update hint")
    except (InvalidToken, httpx2.HTTPError, ValueError, AttributeError):
        log.warning("Push update hint was not confirmed")
