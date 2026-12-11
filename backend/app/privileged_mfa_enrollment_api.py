"""Test-only privileged MFA enrollment and current account identity proof."""

import base64
import os
import re
import secrets
from datetime import datetime, timedelta
from typing import Annotated, Literal, NamedTuple
from uuid import UUID, uuid4

import sqlalchemy as sa
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, ConfigDict, SecretStr
from sqlalchemy.engine import URL
from sqlalchemy.orm import Session

from app.environment import runtime_environment
from app.models import AccessSession, Membership, Tenant, User, WorkspaceAudit
from app.privileged_mfa_adapter import SealedSeeds, TotpVerifier
from app.privileged_mfa_backup_codes import BackupCodes
from app.privileged_mfa_backup_store import backup_codes, consume_code, replace_batch
from app.privileged_mfa_challenges import challenges
from app.privileged_mfa_recovery_proofs import recovery_proofs
from app.privileged_mfa_store import factors
from app.privileged_step_up import FactorState

PRIVATE = {"Cache-Control": "no-store, private", "Pragma": "no-cache"}
MAX_ATTEMPTS = 5
CHALLENGE_TTL = timedelta(minutes=5)
BURST_WINDOW = timedelta(minutes=10)
RESEND_DELAY = timedelta(seconds=30)
MAX_CHALLENGES = 3


class Begin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    purpose: Literal["enroll", "reverify"]


class Proof(BaseModel):
    model_config = ConfigDict(extra="forbid")
    challenge_id: UUID
    code: SecretStr


class SetupRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    challenge_id: UUID


class Scope(NamedTuple):
    tenant_id: UUID
    user_id: UUID
    session_id: UUID
    identity_digest: str
    now: datetime
    session_expires: datetime


class TestSettings(NamedTuple):
    identity_code: str
    seeds: SealedSeeds
    backup_codes: BackupCodes | None


def _error(status: int, message: str) -> HTTPException:
    return HTTPException(status, message, headers=PRIVATE)


def _settings(url: URL) -> TestSettings:
    # This adapter is deliberately unavailable in production even if variables are set.
    if runtime_environment() not in {"test", "development"} or (
        os.environ.get("SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST") != "true"
    ) or (
        url.drivername != "postgresql+psycopg"
        or url.host not in {"127.0.0.1", "::1"}
        or url.database not in {"smartqueue_test", "winterfell_privileged_mfa_test"}
        or url.query
    ):
        raise _error(404, "Not found")
    code = os.environ.get("SMARTQUEUE_MFA_TEST_IDENTITY_CODE", "")
    key = os.environ.get("SMARTQUEUE_MFA_TEST_KEY", "")
    if not re.fullmatch(r"[0-9]{6}", code) or not re.fullmatch(r"[0-9a-fA-F]{64}", key):
        raise _error(503, "Privileged identity verification unavailable")
    backup_key = os.environ.get("SMARTQUEUE_MFA_TEST_BACKUP_KEY", "") if runtime_environment() == "test" else ""
    backup_codes = None
    if backup_key:
        if not re.fullmatch(r"[0-9a-fA-F]{64}", backup_key) or backup_key.lower() == key.lower():
            raise _error(503, "Test backup-code configuration unavailable")
        backup_codes = BackupCodes(bytes.fromhex(backup_key))
    return TestSettings(code, SealedSeeds("test1", {"test1": bytes.fromhex(key)}), backup_codes)


def _scope(
    db: Session, tenant_id: UUID, user_id: UUID, session_id: UUID,
    *, lock_account_sessions: bool = False,
) -> Scope:
    # Same authorization lock order as the future gate; identity is database-authoritative.
    tenant = db.scalar(sa.select(Tenant.id).where(
        Tenant.id == tenant_id, Tenant.status == "active",
    ).with_for_update(read=True))
    owner = db.scalar(sa.select(Membership.user_id).where(
        Membership.tenant_id == tenant_id, Membership.user_id == user_id,
        Membership.status == "active", Membership.role == "owner",
    ).with_for_update(read=True)) if tenant else None
    if not owner:
        raise _error(403, "Permission denied")
    # Recovery locks before the MFA advisory and factor locks, in the same order
    # as other authorization paths. The login advisory serializes new sessions.
    login_identity = None
    if lock_account_sessions:
        from app.main import advisory_lock

        login_identity = db.scalar(sa.select(User.identity_digest).where(User.id == user_id))
        if login_identity is None:
            raise _invalid_proof()
        advisory_lock(db, [login_identity])
        db.execute(sa.select(AccessSession.id).where(AccessSession.user_id == user_id)
                   .order_by(AccessSession.id).with_for_update()).all()
    expires = db.scalar(sa.select(AccessSession.expires_at).where(
        AccessSession.id == session_id, AccessSession.user_id == user_id,
    ).with_for_update(read=True))
    identity = db.scalar(sa.select(User.identity_digest).where(
        User.id == user_id,
    ).with_for_update(read=True))
    # Separate advisory namespace from login, serializing account-wide starts and confirmation
    # even when no active factor row exists yet.
    db.execute(sa.select(sa.func.pg_advisory_xact_lock(
        sa.func.hashtextextended(f"winterfell/mfa-enrollment/{user_id}", 0),
    )))
    now = db.scalar(sa.select(sa.func.clock_timestamp()))
    if expires is None or now is None or expires <= now or identity is None:
        raise _error(401, "Authentication credentials are invalid or expired")
    if lock_account_sessions and identity != login_identity:
        raise _invalid_proof()
    return Scope(tenant_id, user_id, session_id, identity, now, expires)


def _owned(scope: Scope) -> sa.ColumnElement[bool]:
    return sa.and_(
        challenges.c.tenant_id == scope.tenant_id, challenges.c.user_id == scope.user_id,
        challenges.c.session_id == scope.session_id,
        challenges.c.identity_digest == scope.identity_digest, challenges.c.expires_at > scope.now,
    )


def _challenge(db: Session, scope: Scope, challenge_id: UUID) -> sa.RowMapping:
    row = db.execute(sa.select(challenges).where(
        _owned(scope), challenges.c.id == challenge_id,
    )).mappings().one_or_none()
    if row is None:
        raise _invalid_proof()
    return row


def _invalid_proof() -> HTTPException:
    return _error(401, "The privileged challenge or proof is invalid or expired")


def _unavailable_factor(db: Session, scope: Scope) -> None:
    # Never replace even a disabled factor; recovery/replacement are not implemented.
    if db.scalar(sa.select(factors.c.user_id).where(factors.c.user_id == scope.user_id)):
        raise _error(409, "An MFA factor already exists; replacement is not available")


def _audit(db: Session, scope: Scope, action: str) -> None:
    db.execute(sa.insert(WorkspaceAudit).values(
        id=uuid4(), tenant_id=scope.tenant_id, actor_id=scope.user_id, action=action,
        subject_id=scope.user_id, detail={},
    ))


def install_privileged_mfa_routes(app: FastAPI) -> None:
    if getattr(app.state, "privileged_mfa_routes_installed", False):
        return
    app.state.privileged_mfa_routes_installed = True
    from app.main import BEARER, Database, TenantSelector, access_session, browser_access

    Auth = Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER)]
    root = "/api/v1/privileged-mfa"

    def authenticated(
        request: Request, db: Session, credentials: Auth, tenant: UUID, *, lock_account_sessions: bool = False,
    ) -> Scope:
        session: AccessSession | None
        if credentials is None:
            session = browser_access(request, db)
        else:
            session = access_session(db, request.app.state.secret, credentials.credentials)
        if session is None:
            raise _error(401, "Authentication credentials are invalid or expired")
        return _scope(db, tenant, session.user_id, session.id, lock_account_sessions=lock_account_sessions)

    @app.post(f"{root}/challenges", include_in_schema=False)
    def begin(
        request: Request, payload: Begin, db: Database, tenant: TenantSelector, credentials: Auth,
    ) -> JSONResponse:
        _settings(request.app.state.engine.url)
        scope = authenticated(request, db, credentials, tenant)
        if payload.purpose == "enroll":
            _unavailable_factor(db, scope)
        since = scope.now - BURST_WINDOW
        db.execute(sa.delete(challenges).where(
            challenges.c.user_id == scope.user_id, challenges.c.created_at < since,
        ))
        count, latest = db.execute(sa.select(
            sa.func.count(), sa.func.max(challenges.c.created_at),
        ).where(challenges.c.user_id == scope.user_id)).one()
        if count >= MAX_CHALLENGES or (latest is not None and scope.now - latest < RESEND_DELAY):
            raise _error(429, "Privileged identity verification rate limit reached")
        challenge_id = uuid4()
        expiry = min(scope.now + CHALLENGE_TTL, scope.session_expires)
        db.execute(sa.insert(challenges).values(
            id=challenge_id, tenant_id=scope.tenant_id, user_id=scope.user_id,
            session_id=scope.session_id, identity_digest=scope.identity_digest,
            purpose=payload.purpose, created_at=scope.now, expires_at=expiry,
        ))
        db.commit()
        return JSONResponse({
            "challenge_id": str(challenge_id), "expires_at": expiry.isoformat(),
        }, status_code=202, headers=PRIVATE)

    @app.post(f"{root}/identity", include_in_schema=False)
    def identity(
        request: Request, payload: Proof, db: Database, tenant: TenantSelector, credentials: Auth,
    ) -> JSONResponse:
        settings = _settings(request.app.state.engine.url)
        scope = authenticated(request, db, credentials, tenant)
        row = _challenge(db, scope, payload.challenge_id)
        if row.verified_at is not None or row.identity_attempts >= MAX_ATTEMPTS:
            raise _invalid_proof()
        update = sa.update(challenges).where(challenges.c.id == row.id, _owned(scope))
        code = payload.code.get_secret_value()
        if not re.fullmatch(r"[0-9]{6}", code) or not secrets.compare_digest(code, settings.identity_code):
            db.execute(update.values(identity_attempts=row.identity_attempts + 1))
            db.commit()
            raise _invalid_proof()
        result = {"verified_until": row.expires_at.isoformat()}
        if row.purpose == "enroll":
            _unavailable_factor(db, scope)
            seed, version = secrets.token_bytes(20), uuid4()
            sealed = settings.seeds.seal(scope.user_id, version, seed)
            db.execute(update.values(verified_at=scope.now, factor_version=version, pending_payload=sealed))
            result["setup_key"] = base64.b32encode(seed).decode("ascii")
            result["algorithm"] = "SHA1"
            result["digits"] = "6"
            result["period"] = "30"
        else:
            db.execute(update.values(verified_at=scope.now))
        _audit(db, scope, "privileged_identity_reverified")
        db.commit()
        return JSONResponse(result, headers=PRIVATE)

    @app.post(f"{root}/recover-proof", include_in_schema=False)
    def recover_proof(
        request: Request, payload: Proof, db: Database, tenant: TenantSelector, credentials: Auth,
    ) -> JSONResponse:
        settings = _settings(request.app.state.engine.url)
        if settings.backup_codes is None:
            raise _error(404, "Not found")
        scope = authenticated(request, db, credentials, tenant)
        row = _challenge(db, scope, payload.challenge_id)
        if row.purpose != "reverify" or row.verified_at is None:
            raise _invalid_proof()
        # _scope holds the account-wide challenge lock. An independent verification
        # can authorize at most one replacement and cannot change the live session.
        state = db.execute(sa.select(recovery_proofs).where(
            recovery_proofs.c.challenge_id == row.id,
        )).mappings().one_or_none()
        if state is not None and (state.authorized_at is not None or state.attempts >= MAX_ATTEMPTS):
            raise _invalid_proof()
        version = db.scalar(sa.select(factors.c.version).where(
            factors.c.user_id == scope.user_id, factors.c.disabled_at.is_(None),
        ).with_for_update())
        now = db.scalar(sa.select(sa.func.clock_timestamp()))
        if now is None or now >= min(row.expires_at, scope.session_expires):
            raise _invalid_proof()
        digest = (
            settings.backup_codes.digest(scope.user_id, version, payload.code.get_secret_value())
            if version is not None else None
        )
        if version is None or digest is None or not consume_code(db.connection(), scope.user_id, version, digest):
            if state is None:
                db.execute(sa.insert(recovery_proofs).values(challenge_id=row.id, attempts=1))
            else:
                db.execute(sa.update(recovery_proofs).where(
                    recovery_proofs.c.challenge_id == row.id,
                ).values(attempts=state.attempts + 1))
            db.commit()
            raise _invalid_proof()
        values = {"authorized_at": now, "factor_version": version}
        if state is None:
            db.execute(sa.insert(recovery_proofs).values(challenge_id=row.id, **values))
        else:
            db.execute(sa.update(recovery_proofs).where(
                recovery_proofs.c.challenge_id == row.id,
            ).values(**values))
        _audit(db, scope, "privileged_replacement_identity_proven")
        db.commit()
        return JSONResponse({"status": "replacement_authorized"}, headers=PRIVATE)

    @app.post(f"{root}/replacement-setup", include_in_schema=False)
    def replacement_setup(
        request: Request, payload: SetupRequest, db: Database, tenant: TenantSelector, credentials: Auth,
    ) -> JSONResponse:
        settings = _settings(request.app.state.engine.url)
        if settings.backup_codes is None:
            raise _error(404, "Not found")
        scope = authenticated(request, db, credentials, tenant)
        row = _challenge(db, scope, payload.challenge_id)
        if row.purpose != "reverify" or row.verified_at is None:
            raise _invalid_proof()
        proof = db.execute(sa.select(recovery_proofs).where(
            recovery_proofs.c.challenge_id == row.id,
        ).with_for_update()).mappings().one_or_none()
        if proof is None or proof.authorized_at is None or proof.pending_version is not None:
            raise _invalid_proof()
        version = db.scalar(sa.select(factors.c.version).where(
            factors.c.user_id == scope.user_id, factors.c.version == proof.factor_version,
            factors.c.disabled_at.is_(None),
        ).with_for_update())
        now = db.scalar(sa.select(sa.func.clock_timestamp()))
        expiry = min(row.expires_at, scope.session_expires, proof.authorized_at + timedelta(minutes=2))
        if version is None or now is None or not proof.authorized_at <= now < expiry:
            raise _invalid_proof()
        seed, pending_version = secrets.token_bytes(20), uuid4()
        sealed = settings.seeds.seal(scope.user_id, pending_version, seed)
        db.execute(sa.update(recovery_proofs).where(
            recovery_proofs.c.challenge_id == row.id,
        ).values(pending_version=pending_version, pending_payload=sealed, pending_expires_at=expiry))
        _audit(db, scope, "privileged_replacement_setup_started")
        db.commit()
        return JSONResponse({
            "setup_key": base64.b32encode(seed).decode("ascii"),
            "algorithm": "SHA1", "digits": "6", "period": "30",
            "expires_at": expiry.isoformat(),
        }, headers=PRIVATE)

    @app.post(f"{root}/replacement-confirm", include_in_schema=False)
    def replacement_confirm(
        request: Request, payload: Proof, db: Database, tenant: TenantSelector, credentials: Auth,
    ) -> JSONResponse:
        settings = _settings(request.app.state.engine.url)
        if settings.backup_codes is None:
            raise _error(404, "Not found")
        scope = authenticated(request, db, credentials, tenant, lock_account_sessions=True)
        row = _challenge(db, scope, payload.challenge_id)
        if row.purpose != "reverify" or row.verified_at is None:
            raise _invalid_proof()
        proof = db.execute(sa.select(recovery_proofs).where(
            recovery_proofs.c.challenge_id == row.id,
        ).with_for_update()).mappings().one_or_none()
        if (
            proof is None or proof.pending_version is None or proof.pending_payload is None
            or proof.pending_expires_at is None or proof.confirm_attempts >= MAX_ATTEMPTS
        ):
            raise _invalid_proof()
        version = db.scalar(sa.select(factors.c.version).where(
            factors.c.user_id == scope.user_id, factors.c.version == proof.factor_version,
            factors.c.disabled_at.is_(None),
        ).with_for_update())
        now = db.scalar(sa.select(sa.func.clock_timestamp()))
        if version is None or now is None or now >= min(row.expires_at, scope.session_expires, proof.pending_expires_at):
            raise _invalid_proof()
        pending = FactorState(proof.pending_version, proof.pending_payload)
        counter = TotpVerifier(settings.seeds).match_counter(
            scope.user_id, pending, payload.code.get_secret_value(), now,
        )
        if counter is None:
            db.execute(sa.update(recovery_proofs).where(
                recovery_proofs.c.challenge_id == row.id,
            ).values(confirm_attempts=proof.confirm_attempts + 1))
            db.commit()
            raise _invalid_proof()
        db.execute(sa.update(factors).where(
            factors.c.user_id == scope.user_id, factors.c.version == version,
        ).values(version=pending.version, sealed_payload=pending.sealed_payload,
                 last_counter=counter, failed_attempts=0, attempt_window_end=None))
        db.execute(sa.delete(backup_codes).where(backup_codes.c.user_id == scope.user_id))
        # Revokes both browser and bearer sessions. Existing foreign keys also remove
        # step-up grants and every pending challenge for those sessions.
        db.execute(sa.delete(AccessSession).where(AccessSession.user_id == scope.user_id))
        _audit(db, scope, "privileged_authenticator_replaced")
        db.commit()
        return JSONResponse({"status": "replaced", "sign_in_required": True}, headers=PRIVATE)

    @app.post(f"{root}/confirm", include_in_schema=False)
    def confirm(
        request: Request, payload: Proof, db: Database, tenant: TenantSelector, credentials: Auth,
    ) -> JSONResponse:
        settings = _settings(request.app.state.engine.url)
        scope = authenticated(request, db, credentials, tenant)
        row = _challenge(db, scope, payload.challenge_id)
        if (
            row.purpose != "enroll" or row.verified_at is None or row.confirmed_at is not None
            or row.factor_version is None or row.pending_payload is None
            or row.totp_attempts >= MAX_ATTEMPTS
        ):
            raise _invalid_proof()
        _unavailable_factor(db, scope)
        pending = FactorState(row.factor_version, row.pending_payload)
        counter = TotpVerifier(settings.seeds).match_counter(
            scope.user_id, pending, payload.code.get_secret_value(), scope.now
        )
        update = sa.update(challenges).where(challenges.c.id == row.id, _owned(scope))
        if counter is None:
            db.execute(update.values(totp_attempts=row.totp_attempts + 1))
            db.commit()
            raise _invalid_proof()
        db.execute(sa.insert(factors).values(
            user_id=scope.user_id, version=pending.version, sealed_payload=pending.sealed_payload,
            last_counter=counter,
        ))
        result: dict[str, str | list[str]] = {"status": "enrolled"}
        if settings.backup_codes is not None:
            batch = settings.backup_codes.issue(scope.user_id, pending.version)
            if not replace_batch(db.connection(), scope.user_id, pending.version, [item.digest for item in batch]):
                raise _error(409, "The authenticator enrollment changed")
            result["backup_codes"] = [item.display for item in batch]
            _audit(db, scope, "privileged_backup_codes_issued")
        db.execute(update.values(confirmed_at=scope.now, pending_payload=None))
        _audit(db, scope, "privileged_totp_enrolled")
        db.commit()
        return JSONResponse(result, headers=PRIVATE)
