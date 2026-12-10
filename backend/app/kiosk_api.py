"""Issue walk-in tokens from one explicitly authorized kiosk session."""
import hashlib
import re
import secrets
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import FastAPI, Header, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from .live_queue_api import ACTIVE_STATES, KIOSK_ISSUANCE_KEY_PREFIX, allocate_waiting_token, require_queue_service
from .models import KioskGrant, KioskReceipt, LiveQueueSession, LiveQueueToken, Membership, Service, Tenant
from .schemas import ApiSchema
from .staff_api import audit
from .ticket_reference_api import ensure_ticket_reference

KEY_PATTERN = re.compile(r"Kiosk ([A-Za-z0-9_-]{43})")
AUTHORITY = {"owner", "manager"}
KIOSK_LIMIT = 100
COOLDOWN_SECONDS = 2
RequestKey = Annotated[UUID, Header(alias="Idempotency-Key")]


def _digest(value: str) -> str:
    return hashlib.sha256(("wf:kiosk:" + value).encode("ascii")).hexdigest()


class KioskState(ApiSchema):
    enabled: bool
    expires_at: datetime | None = None


class KioskStarted(KioskState):
    kiosk_key: str


class KioskAvailability(ApiSchema):
    accepting_walk_ins: bool


class AnonymousCheckIn(ApiSchema):
    """No personal fields or tenant/service selectors are accepted."""


class KioskTicket(ApiSchema):
    token_number: int
    business_date: date
    reference: str


def install_kiosk_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    def hidden() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Kiosk unavailable.")

    def no_store(response: Response) -> None:
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"

    def manage(db: Session, tenant_id: UUID, user_id: UUID, session_id: UUID, *, lock: bool) -> LiveQueueSession:
        if service_role(db, tenant_id, user_id, lock=lock) not in AUTHORITY:
            raise ApiError(403, "PERMISSION_DENIED", "Only owners and managers may manage the kiosk.")
        lane = db.get(LiveQueueSession, session_id)
        if lane is None or lane.tenant_id != tenant_id:
            raise hidden()
        return lane

    def eligible_end(db: Session, lane: LiveQueueSession, now: datetime) -> datetime | None:
        if lane.status not in ACTIVE_STATES:
            return None
        tz = db.scalar(select(Tenant.timezone).where(Tenant.id == lane.tenant_id, Tenant.status == "active"))
        if tz is None:
            return None
        zone = ZoneInfo(tz)
        if lane.business_date != now.astimezone(zone).date():
            return None
        active = db.scalar(select(Service.id).where(Service.tenant_id == lane.tenant_id,
                                                   Service.id == lane.service_id, Service.active,
                                                   Service.mode != "appointment_only"))
        if active is None:
            return None
        return datetime.combine(lane.business_date + timedelta(days=1), time.min, zone)

    def state(db: Session, lane: LiveQueueSession, grant: KioskGrant | None, now: datetime) -> KioskState:
        if grant is None or grant.revoked_at is not None or grant.expires_at <= now:
            return KioskState(enabled=False)
        member = db.get(Membership, (grant.tenant_id, grant.enabled_by))
        if (member is None or member.status != "active" or member.role not in AUTHORITY
                or eligible_end(db, lane, now) is None):
            return KioskState(enabled=False)
        return KioskState(enabled=True, expires_at=grant.expires_at.astimezone(UTC))

    @app.get("/api/v1/queue/sessions/{session_id}/kiosk", responses=SERVICE_ERRORS)
    def kiosk_status(session_id: UUID, user_id: Principal, db: Database, tenant_id: TenantSelector,
                     response: Response) -> KioskState:
        lane = manage(db, tenant_id, user_id, session_id, lock=False)
        no_store(response)
        return state(db, lane, db.get(KioskGrant, (tenant_id, session_id)), datetime.now(UTC))

    @app.post("/api/v1/queue/sessions/{session_id}/kiosk", responses=SERVICE_ERRORS)
    def start_kiosk(session_id: UUID, user_id: Principal, db: Database, tenant_id: TenantSelector,
                    response: Response) -> KioskStarted:
        lane = manage(db, tenant_id, user_id, session_id, lock=True)
        require_queue_service(db, tenant_id, lane.service_id)
        now = datetime.now(UTC)
        end = eligible_end(db, lane, now)
        if end is None:
            raise ApiError(409, "KIOSK_CLOSED", "Use an open or paused queue for today.")
        expires = min(now + timedelta(hours=8), end)
        secret = secrets.token_urlsafe(32)
        grant = db.get(KioskGrant, (tenant_id, session_id))
        if grant is None:
            db.add(KioskGrant(tenant_id=tenant_id, session_id=session_id, enabled_by=user_id,
                              key_digest=_digest(secret), expires_at=expires))
        else:
            grant.enabled_by, grant.key_digest, grant.expires_at = user_id, _digest(secret), expires
            grant.revoked_at = None
            # Keep the issuance quota and cooldown across rotations.
        audit(db, tenant_id, user_id, "kiosk_enabled", session_id, {})
        db.commit()
        no_store(response)
        return KioskStarted(enabled=True, expires_at=expires.astimezone(UTC), kiosk_key=secret)

    @app.delete("/api/v1/queue/sessions/{session_id}/kiosk", responses=SERVICE_ERRORS)
    def stop_kiosk(session_id: UUID, user_id: Principal, db: Database, tenant_id: TenantSelector,
                   response: Response) -> KioskState:
        manage(db, tenant_id, user_id, session_id, lock=True)
        grant = db.get(KioskGrant, (tenant_id, session_id))
        if grant is not None and grant.revoked_at is None:
            grant.revoked_at = datetime.now(UTC)
            audit(db, tenant_id, user_id, "kiosk_revoked", session_id, {})
        db.commit()
        no_store(response)
        return KioskState(enabled=False)

    def authorize_key(db: Session, authorization: str | None, *, lock: bool
                      ) -> tuple[KioskGrant, LiveQueueSession, datetime]:
        match = KEY_PATTERN.fullmatch(authorization or "")
        if match is None:
            raise hidden()
        digest = _digest(match[1])
        destination = db.execute(select(KioskGrant.tenant_id, KioskGrant.session_id, KioskGrant.enabled_by).where(
            KioskGrant.key_digest == digest, KioskGrant.revoked_at.is_(None),
            KioskGrant.expires_at > datetime.now(UTC))).one_or_none()
        if destination is None:
            raise hidden()
        tenant_id, session_id, enabled_by = destination
        try:
            # Same tenant-first row lock as staff issuance, revocation and session closure.
            role = service_role(db, tenant_id, enabled_by, lock=lock)
        except ApiError as exc:
            raise hidden() from exc
        if role not in AUTHORITY:
            raise hidden()
        now = datetime.now(UTC)
        grant = db.get(KioskGrant, (tenant_id, session_id))
        lane = db.get(LiveQueueSession, session_id)
        if (grant is None or grant.key_digest != digest or grant.enabled_by != enabled_by
                or grant.revoked_at is not None or grant.expires_at <= now
                or lane is None or lane.tenant_id != tenant_id or eligible_end(db, lane, now) is None):
            raise hidden()
        return grant, lane, now

    @app.get("/api/v1/kiosk", responses=SERVICE_ERRORS)
    def kiosk_available(db: Database, response: Response,
                        authorization: Annotated[str | None, Header()] = None) -> KioskAvailability:
        grant, lane, _ = authorize_key(db, authorization, lock=False)
        no_store(response)
        return KioskAvailability(accepting_walk_ins=lane.status == "open" and grant.issued_count < KIOSK_LIMIT)

    @app.post("/api/v1/kiosk/check-in", status_code=201, responses=SERVICE_ERRORS)
    def check_in(payload: AnonymousCheckIn, request_key: RequestKey, db: Database, response: Response, request: Request,
                 authorization: Annotated[str | None, Header()] = None) -> KioskTicket:
        grant, lane, now = authorize_key(db, authorization, lock=True)
        no_store(response)
        # Bind retries to the grant generation; do not persist browser-supplied raw credential material.
        request_digest = _digest(grant.key_digest + ":" + str(request_key))
        previous = db.get(KioskReceipt, (lane.tenant_id, lane.id, request_digest))
        if previous is not None:
            token = db.scalar(select(LiveQueueToken).where(
                LiveQueueToken.tenant_id == lane.tenant_id, LiveQueueToken.session_id == lane.id,
                LiveQueueToken.token_number == previous.token_number))
            if token is None:
                raise hidden()
            result = KioskTicket(token_number=token.token_number, business_date=lane.business_date,
                                 reference=ensure_ticket_reference(request.app.state.secret, token))
            db.commit()
            return result
        if lane.status != "open":
            raise ApiError(409, "KIOSK_PAUSED", "This kiosk is not accepting walk-ins.")
        if grant.issued_count >= KIOSK_LIMIT:
            raise ApiError(409, "KIOSK_ISSUE_LIMIT", "Please check in at reception.")
        if grant.last_issued_at is not None and (now - grant.last_issued_at).total_seconds() < COOLDOWN_SECONDS:
            raise ApiError(429, "KIOSK_COOLDOWN", "Please wait a moment before trying again.", COOLDOWN_SECONDS)
        token = allocate_waiting_token(db, lane, grant.enabled_by, KIOSK_ISSUANCE_KEY_PREFIX + uuid4().hex,
                                       now=now, kiosk=True)
        grant.issued_count += 1
        grant.last_issued_at = now
        db.add(KioskReceipt(tenant_id=lane.tenant_id, session_id=lane.id, request_digest=request_digest,
                            token_number=token.token_number))
        result = KioskTicket(token_number=token.token_number, business_date=lane.business_date,
                             reference=ensure_ticket_reference(request.app.state.secret, token))
        db.commit()
        return result
