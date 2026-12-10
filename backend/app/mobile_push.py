"""Private, session-bound push enrollment and transactional alert staging."""
import base64
import hmac
import os
import re
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

from cryptography.fernet import Fernet
from fastapi import Depends, FastAPI, Request
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from sqlalchemy import delete, func, literal, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .models import AccessSession, MobilePushAlert, MobilePushRegistration

ADDRESS = re.compile(r"(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]{10,140}\]")


def push_cipher(secret: bytes) -> Fernet:
    return Fernet(base64.urlsafe_b64encode(hmac.digest(secret, b"winterfell:push-cipher:v1", "sha256")))


def push_configured() -> bool:
    return (os.environ.get("SMARTQUEUE_ENABLE_MOBILE_PUSH") == "true"
            and bool(os.environ.get("SMARTQUEUE_EXPO_PUSH_ACCESS_TOKEN", "").strip()))


class PushEnrollment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    address: SecretStr = Field(max_length=160)


class PushState(BaseModel):
    available: bool
    enabled: bool


def stage_push(db: Session, kind: Literal["proposal", "waitlist"], source_id: UUID,
               customer_id: UUID, expires_at: datetime) -> None:
    if not push_configured():
        return
    now = datetime.now(UTC)
    selectable = select(
        MobilePushRegistration.session_id, literal(kind), literal(source_id),
        func.least(literal(expires_at), AccessSession.expires_at, literal(now + timedelta(minutes=5))),
    ).join(AccessSession, AccessSession.id == MobilePushRegistration.session_id).where(
        AccessSession.user_id == customer_id, AccessSession.expires_at > now,
    )
    db.execute(insert(MobilePushAlert).from_select(
        ["session_id", "kind", "source_id", "expires_at"], selectable, include_defaults=False,
    ).on_conflict_do_nothing())


def install_mobile_push_routes(app: FastAPI) -> None:
    from .main import API, BEARER, ERROR_RESPONSES, ApiError, Database, bearer_access

    Credentials = Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER)]

    @app.get(f"{API}/account/mobile-push", responses=ERROR_RESPONSES)
    def push_state(request: Request, db: Database, credentials: Credentials) -> PushState:
        access = bearer_access(request, db, credentials)
        available = push_configured()
        return PushState(available=available, enabled=available and db.get(MobilePushRegistration, access.id) is not None)

    @app.put(f"{API}/account/mobile-push", responses=ERROR_RESPONSES)
    def enable_push(payload: PushEnrollment, request: Request, db: Database,
                    credentials: Credentials) -> PushState:
        access = bearer_access(request, db, credentials)
        address = payload.address.get_secret_value()
        if not push_configured():
            raise ApiError(503, "PUSH_UNAVAILABLE", "Push notifications are not configured.")
        if not ADDRESS.fullmatch(address):
            raise ApiError(422, "INVALID_PUSH_ADDRESS", "This device could not be registered.")
        # Serialize enroll/remove for the caller, never move an active address between sessions.
        active = db.scalar(select(AccessSession).where(
            AccessSession.id == access.id, AccessSession.expires_at > datetime.now(UTC),
        ).with_for_update())
        if active is None:
            raise ApiError(401, "INVALID_SESSION", "Your sign-in has ended.")
        secret = request.app.state.secret
        digest = hmac.digest(secret, b"winterfell:push-address:v1:" + address.encode(), "sha256").hex()
        current = db.get(MobilePushRegistration, active.id)
        if current is None or current.address_digest != digest:
            if current is not None:
                db.delete(current)
                db.flush()
            expired = select(AccessSession.id).where(AccessSession.expires_at <= datetime.now(UTC))
            db.execute(delete(MobilePushRegistration).where(
                MobilePushRegistration.address_digest == digest, MobilePushRegistration.session_id.in_(expired),
            ))
            db.add(MobilePushRegistration(session_id=active.id, address_digest=digest,
                                          address_ciphertext=push_cipher(secret).encrypt(address.encode()).decode()))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            raise ApiError(409, "PUSH_REGISTRATION_CONFLICT", "This device is already registered for another sign-in.") from None
        return PushState(available=True, enabled=True)

    @app.delete(f"{API}/account/mobile-push", responses=ERROR_RESPONSES)
    def disable_push(request: Request, db: Database, credentials: Credentials) -> PushState:
        access = bearer_access(request, db, credentials)
        db.execute(select(AccessSession.id).where(AccessSession.id == access.id).with_for_update())
        db.execute(delete(MobilePushRegistration).where(MobilePushRegistration.session_id == access.id))
        db.commit()
        return PushState(available=push_configured(), enabled=False)
