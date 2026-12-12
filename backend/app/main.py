import asyncio
import base64
import binascii
import hashlib
import hmac
import logging
import os
import re
import secrets
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from fastapi import Depends, FastAPI, Header, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import create_engine, delete, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from .database_admission import DatabaseAdmission, DatabaseAdmissionMiddleware
from .environment import runtime_environment
from .models import AccessSession, Membership, OtpChallenge, Service, Tenant, User
from .schemas import (
    Challenge,
    CreateService,
    CreateTenant,
    Error,
    Identity,
    ServicePage,
    ServiceResponse,
    SessionResponse,
    SessionSummary,
    TenantPage,
    TenantResponse,
    Verify,
    WebSessionResponse,
)
from .security import response_security_headers
from .web_session import (
    SESSION_HEADER,
    WEB_HEADER,
    browser_request_allowed,
    valid_session_token,
    web_cookie_name,
    web_cookie_secure,
)

API = "/api/v1"
AUTH_ERROR = "Authentication credentials are invalid or expired."
OTP_ERROR = "The challenge or verification code is invalid or expired."
BEARER = HTTPBearer(auto_error=False, scheme_name="session")
ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    status: {"model": Error} for status in (401, 403, 409, 429, 503)
}
# Keep the published description independent of Python’s HTTPStatus wording.
ERROR_RESPONSES[422] = {"model": Error, "description": "Unprocessable Content"}


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, retry_after: int | None = None):
        self.status = status
        self.code = code
        self.message = message
        self.retry_after = retry_after


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    environment = runtime_environment()
    mock_otp_enabled = os.environ.get("SMARTQUEUE_ENABLE_MOCK_OTP") == "true"
    if environment == "production" and mock_otp_enabled:
        raise RuntimeError("Mock OTP is forbidden in production.")

    database_url = os.environ.get("DATABASE_URL", "")
    if not database_url or make_url(database_url).drivername != "postgresql+psycopg":
        raise RuntimeError("DATABASE_URL must use postgresql+psycopg.")
    secret = os.environ.get("SMARTQUEUE_SECRET", "")
    if len(secret) < 32:
        raise RuntimeError("SMARTQUEUE_SECRET must contain at least 32 characters.")
    mock_code = None
    if mock_otp_enabled:
        mock_code = os.environ.get("SMARTQUEUE_MOCK_OTP_CODE", "")
        if not re.fullmatch(r"[0-9]{6}", mock_code):
            raise RuntimeError("SMARTQUEUE_MOCK_OTP_CODE must be a synthetic six-digit code.")
    app.state.secret = secret.encode()
    app.state.mock_code = mock_code
    app.state.database_admission = DatabaseAdmission()
    from .phase1_db_timing import TimedQueuePool, database_timing_enabled, install_sql_timing

    if database_timing_enabled(environment):
        app.state.engine = create_engine(database_url, poolclass=TimedQueuePool, pool_pre_ping=True,
                                         hide_parameters=True)
        install_sql_timing(app.state.engine)
    else:
        app.state.engine = create_engine(database_url, pool_pre_ping=True, hide_parameters=True)
    # A bounded periodic job uses the same tenant lock as booking mutations.
    # Test processes remain deterministic; they exercise refresh explicitly.
    from .recurring import refresh_due

    # Local opt-in only. Production activation needs separate operational review.
    reoffer_enabled = (environment == "development"
                       and os.environ.get("SMARTQUEUE_ENABLE_WAITLIST_REOFFER") == "true")

    stop = asyncio.Event()

    async def rolling_worker() -> None:
        while not stop.is_set():
            try:
                await asyncio.to_thread(refresh_due, app.state.engine)
            except SQLAlchemyError:
                logging.getLogger(__name__).warning("Recurring refresh unavailable; will retry")
            try:
                await asyncio.wait_for(stop.wait(), timeout=60)
            except TimeoutError:
                pass

    async def reoffer_worker() -> None:
        from .appointment_reoffer_worker import sweep_due_reoffers

        cursor: UUID | None = None
        while not stop.is_set():
            try:
                cursor = await asyncio.to_thread(sweep_due_reoffers, app.state.engine, cursor)
            except SQLAlchemyError:
                logging.getLogger(__name__).warning("Waitlist reoffer sweep unavailable; will retry")
            try:
                await asyncio.wait_for(stop.wait(), timeout=60)
            except TimeoutError:
                pass

    async def mobile_push_worker() -> None:
        from .mobile_push_worker import dispatch_push
        while not stop.is_set():
            try:
                await asyncio.to_thread(dispatch_push, app.state.engine, app.state.secret)
            except SQLAlchemyError:
                logging.getLogger(__name__).warning("Mobile push sweep unavailable")
            try:
                await asyncio.wait_for(stop.wait(), timeout=15)
            except TimeoutError:
                pass

    from .mobile_push import push_configured
    push_task = (asyncio.create_task(mobile_push_worker())
                 if environment != "test" and push_configured() else None)
    worker = asyncio.create_task(rolling_worker()) if environment != "test" else None
    reoffer_task = asyncio.create_task(reoffer_worker()) if reoffer_enabled else None
    try:
        yield
    finally:
        stop.set()
        if worker is not None:
            await worker
        if reoffer_task is not None:
            await reoffer_task
        if push_task is not None:
            await push_task
        app.state.engine.dispose()


app = FastAPI(title="SmartQueue AI", version="0.1.0", lifespan=lifespan)
app.add_middleware(DatabaseAdmissionMiddleware, prefix=API)


@app.middleware("http")
async def request_context(
    request: Request, call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    request.state.request_id = str(uuid4())
    response = await call_next(request)
    response.headers["X-Request-ID"] = request.state.request_id
    for name, value in response_security_headers(request.url.path, runtime_environment()).items():
        response.headers[name] = value
    return response


@app.exception_handler(ApiError)
async def handle_error(request: Request, error: ApiError) -> JSONResponse:
    headers = {"WWW-Authenticate": "Bearer"} if error.status == 401 else {}
    if error.retry_after is not None:
        headers["Retry-After"] = str(error.retry_after)
    return JSONResponse(
        Error(code=error.code, message=error.message, request_id=request.state.request_id).model_dump(),
        status_code=error.status,
        headers=headers,
    )


@app.exception_handler(RequestValidationError)
async def handle_validation(request: Request, error: RequestValidationError) -> JSONResponse:
    return await handle_error(request, ApiError(422, "INVALID_INPUT", "Request validation failed."))


@app.exception_handler(SQLAlchemyError)
async def handle_db_error(request: Request, error: SQLAlchemyError) -> JSONResponse:
    return await handle_error(
        request, ApiError(503, "DATABASE_UNAVAILABLE", "Database operation unavailable."),
    )


def database(request: Request) -> Iterator[Session]:
    with Session(request.app.state.engine) as session:
        yield session


Database = Annotated[Session, Depends(database)]


def digest(request: Request, scope: str, value: str) -> str:
    key: bytes = request.app.state.secret
    return hmac.new(key, f"{scope}:{value}".encode(), hashlib.sha256).hexdigest()


def auth_unavailable(request: Request) -> str:
    code: str | None = request.app.state.mock_code
    if code is None:
        raise ApiError(503, "AUTH_UNAVAILABLE", "OTP delivery is unavailable.")
    return code


def advisory_lock(db: Session, hashes: list[str]) -> None:
    for value in sorted(set(hashes)):
        key = int.from_bytes(bytes.fromhex(value[:16]), byteorder="big", signed=True)
        db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})


def start_challenge(
    request: Request, db: Session, payload: Identity, purpose: Literal["register", "login"],
) -> Challenge:
    auth_unavailable(request)
    now = datetime.now(UTC)
    identity = digest(request, "identity", f"{payload.channel}:{payload.identifier}")
    address = request.client.host if request.client else "unknown"
    requester = digest(request, "otp-requester", address)
    advisory_lock(db, [identity, requester])
    recent = now - timedelta(minutes=10)
    identity_count, latest = db.execute(
        select(func.count(), func.max(OtpChallenge.created_at)).where(
            OtpChallenge.identity_digest == identity, OtpChallenge.created_at >= recent,
        ),
    ).one()
    requester_count = db.scalar(
        select(func.count()).select_from(OtpChallenge).where(
            OtpChallenge.requester_digest == requester, OtpChallenge.created_at >= recent,
        ),
    ) or 0
    if identity_count >= 5 or requester_count >= 20:
        raise ApiError(429, "OTP_RATE_LIMIT", "Verification request limit reached.", 600)
    if latest is not None and (now - latest).total_seconds() < 30:
        raise ApiError(429, "OTP_RATE_LIMIT", "Verification request limit reached.", 30)
    challenge = OtpChallenge(
        id=uuid4(), identity_digest=identity, requester_digest=requester, purpose=purpose,
        created_at=now, expires_at=now + timedelta(minutes=5),
    )
    response = Challenge(
        challenge_id=challenge.id, expires_at=challenge.expires_at,
        resend_after=now + timedelta(seconds=30),
    )
    db.add(challenge)
    db.commit()
    return response


@app.post(f"{API}/auth/register", status_code=202, operation_id="register", responses=ERROR_RESPONSES)
def register(request: Request, payload: Identity, db: Database) -> Challenge:
    return start_challenge(request, db, payload, "register")


@app.post(f"{API}/auth/login", status_code=202, operation_id="login", responses=ERROR_RESPONSES)
def login(request: Request, payload: Identity, db: Database) -> Challenge:
    return start_challenge(request, db, payload, "login")


@app.post(f"{API}/auth/verify-otp", operation_id="verifyOtp", responses=ERROR_RESPONSES)
def verify_otp(request: Request, payload: Verify, db: Database) -> SessionResponse:
    return issue_session(request, payload, db)[0]


def issue_session(request: Request, payload: Verify, db: Session,
                  *, replace_token: str = "") -> tuple[SessionResponse, UUID]:
    mock_code = auth_unavailable(request)
    now = datetime.now(UTC)
    challenge = db.scalar(
        select(OtpChallenge).where(OtpChallenge.id == payload.challenge_id).with_for_update(),
    )
    if challenge is None or challenge.consumed_at is not None or challenge.expires_at <= now:
        raise ApiError(401, "INVALID_OTP", OTP_ERROR)
    if challenge.attempts >= 5:
        raise ApiError(429, "OTP_RATE_LIMIT", "Verification attempt limit reached.", 300)
    if not secrets.compare_digest(mock_code, payload.code):
        challenge.attempts += 1
        db.commit()
        raise ApiError(401, "INVALID_OTP", OTP_ERROR)
    advisory_lock(db, [challenge.identity_digest])
    user = db.scalar(select(User).where(User.identity_digest == challenge.identity_digest))
    challenge.consumed_at = now
    if user is None:
        if challenge.purpose != "register":
            db.commit()
            raise ApiError(401, "INVALID_OTP", OTP_ERROR)
        user = User(identity_digest=challenge.identity_digest, verified_at=now)
        db.add(user)
        db.flush()
    token = secrets.token_urlsafe(32)
    expires = now + timedelta(minutes=30)
    user_id = user.id
    session_id = uuid4()
    db.add(AccessSession(id=session_id, user_id=user_id, token_digest=digest(request, "session", token),
                         expires_at=expires))
    if valid_session_token(replace_token):
        db.execute(delete(AccessSession).where(
            AccessSession.token_digest == digest(request, "session", replace_token),
        ))
    db.commit()
    return SessionResponse(
        access_token=token, token_type="Bearer", expires_at=expires, user_id=user_id,
    ), session_id


def require_browser_request(request: Request) -> None:
    if not browser_request_allowed(request.method, request.headers.get(WEB_HEADER), request.headers.get("Origin")):
        raise ApiError(403, "INVALID_ORIGIN", "Browser request not allowed.")


def access_session(db: Session, secret: bytes, token: str) -> AccessSession | None:
    if not valid_session_token(token):
        return None
    token_digest = hmac.new(secret, f"session:{token}".encode(), hashlib.sha256).hexdigest()
    return db.scalar(select(AccessSession).where(
        AccessSession.token_digest == token_digest, AccessSession.expires_at > datetime.now(UTC),
    ))


def browser_access(request: Request, db: Session, *, bind_reference: bool = True) -> AccessSession:
    require_browser_request(request)
    token = request.cookies.get(web_cookie_name(), "")
    session = access_session(db, request.app.state.secret, token)
    if session is None or (bind_reference and request.headers.get(SESSION_HEADER) != str(session.id)):
        raise ApiError(401, "INVALID_SESSION", AUTH_ERROR)
    return session


def web_session_response(db: Session, user_id: UUID, session_id: UUID, expires: datetime) -> WebSessionResponse:
    # Bounded distinct role lookup; never rely on browser-selected roles.
    roles = set(db.scalars(select(Membership.role).join(Tenant, Tenant.id == Membership.tenant_id).where(
        Membership.user_id == user_id, Membership.status == "active", Tenant.status == "active",
    ).distinct()).all())
    return WebSessionResponse(user_id=user_id, session_id=session_id, expires_at=expires,
                              can_use_operations=bool(roles & {"owner", "manager", "receptionist"}),
                              can_use_queue=bool(roles & {"owner", "manager", "receptionist", "counter_staff"}))


@app.post(f"{API}/auth/web/verify-otp", responses=ERROR_RESPONSES)
def verify_web_otp(request: Request, payload: Verify, db: Database, response: Response) -> WebSessionResponse:
    require_browser_request(request)
    # A successful replacement revokes the previous browser credential. Never return
    # the secret to JavaScript. Native clients use the existing bearer endpoint.
    previous = request.cookies.get(web_cookie_name(), "")
    issued, session_id = issue_session(request, payload, db, replace_token=previous)
    result = web_session_response(db, issued.user_id, session_id, issued.expires_at)
    response.set_cookie(web_cookie_name(), issued.access_token, max_age=1800, path="/",
                        httponly=True, secure=web_cookie_secure(), samesite="strict")
    return result


@app.get(f"{API}/auth/web/session", responses=ERROR_RESPONSES)
def restore_web_session(request: Request, db: Database) -> WebSessionResponse:
    session = browser_access(request, db, bind_reference=False)
    return web_session_response(db, session.user_id, session.id, session.expires_at)


def principal(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER)],
) -> UUID:
    # Release the auth connection before the endpoint transaction starts.
    with Session(request.app.state.engine) as auth_db:
        if credentials is not None:
            user_id = session_user(auth_db, request.app.state.secret, credentials.credentials)
        else:
            if web_cookie_name() not in request.cookies:
                raise ApiError(401, "INVALID_SESSION", AUTH_ERROR)
            user_id = browser_access(request, auth_db).user_id
    if user_id is None:
        raise ApiError(401, "INVALID_SESSION", AUTH_ERROR)
    return user_id


def session_user(db: Session, secret: bytes, token: str) -> UUID | None:
    session = access_session(db, secret, token)
    return session.user_id if session is not None else None


Principal = Annotated[UUID, Depends(principal)]


@app.post(f"{API}/auth/logout", responses=ERROR_RESPONSES)
def logout(request: Request, user_id: Principal, db: Database,
           credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER)]) -> dict[str, str]:
    if credentials is None:
        raise ApiError(401, "INVALID_SESSION", AUTH_ERROR)
    db.execute(delete(AccessSession).where(AccessSession.user_id == user_id,
                                          AccessSession.token_digest == digest(request, "session", credentials.credentials)))
    db.commit()
    return {"status": "signed_out"}


@app.post(f"{API}/auth/web/logout", responses=ERROR_RESPONSES)
def logout_web(request: Request, db: Database, response: Response) -> dict[str, str]:
    require_browser_request(request)
    token = request.cookies.get(web_cookie_name(), "")
    session = access_session(db, request.app.state.secret, token)
    if session is not None:
        if request.headers.get(SESSION_HEADER) != str(session.id):
            raise ApiError(409, "SESSION_CHANGED", "Browser session changed. Sign out from the current session.")
        db.execute(delete(AccessSession).where(AccessSession.id == session.id))
        db.commit()
    response.delete_cookie(web_cookie_name(), path="/", secure=web_cookie_secure(), httponly=True, samesite="strict")
    return {"status": "signed_out"}


def account_sessions(db: Session, current: AccessSession) -> list[SessionSummary]:
    rows = db.scalars(select(AccessSession).where(
        AccessSession.user_id == current.user_id, AccessSession.expires_at > datetime.now(UTC),
    ).order_by((AccessSession.id == current.id).desc(), AccessSession.created_at.desc(), AccessSession.id).limit(50)).all()
    return [SessionSummary(session_id=row.id, created_at=row.created_at, expires_at=row.expires_at,
                           current=row.id == current.id) for row in rows]


def revoke_other_session(db: Session, current: AccessSession, session_id: UUID) -> dict[str, str]:
    if session_id == current.id:
        raise ApiError(409, "CURRENT_SESSION", "Use sign out to revoke your current session.")
    # Never reveal whether another user's session reference exists.
    db.execute(delete(AccessSession).where(AccessSession.id == session_id, AccessSession.user_id == current.user_id))
    db.commit()
    return {"status": "revoked"}


def bearer_access(request: Request, db: Session,
                  credentials: HTTPAuthorizationCredentials | None) -> AccessSession:
    current = access_session(db, request.app.state.secret, credentials.credentials) if credentials else None
    if current is None:
        raise ApiError(401, "INVALID_SESSION", AUTH_ERROR)
    return current


@app.get(f"{API}/auth/sessions", responses=ERROR_RESPONSES)
def list_native_sessions(request: Request, db: Database, response: Response,
                         credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER)]) -> list[SessionSummary]:
    response.headers["Cache-Control"] = "private, no-store"
    return account_sessions(db, bearer_access(request, db, credentials))


@app.post(f"{API}/auth/sessions/{{session_id}}/revoke", responses=ERROR_RESPONSES)
def revoke_native_session(request: Request, session_id: UUID, db: Database, response: Response,
                          credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER)]) -> dict[str, str]:
    response.headers["Cache-Control"] = "private, no-store"
    return revoke_other_session(db, bearer_access(request, db, credentials), session_id)


@app.get(f"{API}/auth/web/sessions", responses=ERROR_RESPONSES)
def list_web_sessions(request: Request, db: Database) -> list[SessionSummary]:
    return account_sessions(db, browser_access(request, db))


@app.post(f"{API}/auth/web/sessions/{{session_id}}/revoke", responses=ERROR_RESPONSES)
def revoke_web_session(request: Request, session_id: UUID, db: Database) -> dict[str, str]:
    return revoke_other_session(db, browser_access(request, db), session_id)


def make_cursor(request: Request, user_id: UUID, tenant_id: UUID) -> str:
    signature = digest(request, "tenant-cursor", f"{user_id}:{tenant_id}")
    return base64.urlsafe_b64encode(tenant_id.bytes + bytes.fromhex(signature)).decode()


def parse_cursor(request: Request, user_id: UUID, cursor: str) -> UUID:
    try:
        raw = base64.b64decode(cursor, altchars=b"-_", validate=True)
        tenant_id = UUID(bytes=raw[:16])
        if len(raw) != 48 or not hmac.compare_digest(make_cursor(request, user_id, tenant_id), cursor):
            raise ValueError("Invalid cursor")
    except (ValueError, binascii.Error) as exc:
        raise ApiError(422, "INVALID_CURSOR", "Pagination cursor is invalid.") from exc
    return tenant_id


def tenant_response(tenant: Tenant, role: str) -> TenantResponse:
    return TenantResponse.model_validate({
        "id": tenant.id, "name": tenant.name, "slug": tenant.slug, "category": tenant.category,
        "timezone": tenant.timezone, "status": tenant.status, "role": role,
    })


@app.get(f"{API}/tenants", operation_id="listTenants", responses=ERROR_RESPONSES)
def list_tenants(
    request: Request, user_id: Principal, db: Database,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    cursor: Annotated[str | None, Query(max_length=64)] = None,
) -> TenantPage:
    query = (
        select(Tenant, Membership.role).join(Membership, Membership.tenant_id == Tenant.id)
        .where(Membership.user_id == user_id, Membership.status == "active")
        .order_by(Tenant.id).limit(limit + 1)
    )
    if cursor is not None:
        query = query.where(Tenant.id > parse_cursor(request, user_id, cursor))
    rows = db.execute(query).all()
    return TenantPage(
        items=[tenant_response(tenant, role) for tenant, role in rows[:limit]],
        next_cursor=make_cursor(request, user_id, rows[limit - 1][0].id)
        if len(rows) > limit else None,
    )


@app.post(f"{API}/tenants", status_code=201, operation_id="createTenant", responses=ERROR_RESPONSES)
def create_tenant(request: Request, payload: CreateTenant, user_id: Principal, db: Database) -> TenantResponse:
    # Production businesses require verification; synthetic local development/test
    # creation remains compatible with existing fixtures and operations.
    return create_tenant_record(request, payload, user_id, db, pending=runtime_environment() == "production")


@app.post(f"{API}/business-applications", status_code=201, responses=ERROR_RESPONSES)
def apply_for_business(request: Request, payload: CreateTenant, user_id: Principal, db: Database) -> TenantResponse:
    # The customer-facing application is pending even in development. Approval
    # must be implemented through separately authorized platform administration.
    return create_tenant_record(request, payload, user_id, db, pending=True)


def create_tenant_record(request: Request, payload: CreateTenant, user_id: UUID, db: Session,
                         *, pending: bool) -> TenantResponse:
    if pending:
        advisory_lock(db, [digest(request, "business-applicant", str(user_id))])
        pending_count = db.scalar(select(func.count()).select_from(Membership).join(
            Tenant, Tenant.id == Membership.tenant_id,
        ).where(Membership.user_id == user_id, Membership.role == "owner", Tenant.status == "pending")) or 0
        if pending_count >= 3:
            raise ApiError(409, "APPLICATION_LIMIT", "You have reached the pending business application limit.")
    tenant = Tenant(id=uuid4(), status="pending" if pending else "active", **payload.model_dump())
    db.add(tenant)
    try:
        db.flush()
        db.add(Membership(tenant_id=tenant.id, user_id=user_id, role="owner"))
        response = tenant_response(tenant, "owner")
        db.commit()
    except IntegrityError as exc:
        if getattr(getattr(exc.orig, "diag", None), "constraint_name", None) != "tenants_slug_key":
            raise
        raise ApiError(409, "TENANT_SLUG_CONFLICT", "Tenant slug is unavailable.") from exc
    return response


@app.get("/healthz")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/readyz", responses={503: {"model": Error}})
def readiness(db: Database) -> dict[str, str]:
    db.execute(select(User.id).limit(1))
    return {"status": "ready"}


SERVICE_ERRORS = ERROR_RESPONSES | {404: {"model": Error}}
TenantSelector = Annotated[UUID, Header(alias="X-Tenant-ID")]


def service_role(db: Session, tenant_id: UUID, user_id: UUID, *, lock: bool = True) -> str:
    membership = select(Membership.role).join(Tenant, Tenant.id == Membership.tenant_id).where(
        Membership.tenant_id == tenant_id, Membership.user_id == user_id,
        Membership.status == "active", Tenant.status == "active",
    )
    if lock:
        # Deny nonmembers before taking any tenant row lock. Recheck after locking
        # so a concurrent membership revocation cannot authorize a stale role.
        if db.scalar(membership) is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        # Match scheduling and recurring generation: tenant FIRST, membership
        # SECOND. A joined FOR UPDATE can lock membership first depending on plan.
        tenant = db.scalar(select(Tenant.id).where(
            Tenant.id == tenant_id, Tenant.status == "active",
        ).with_for_update(of=Tenant))
        if tenant is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        membership = membership.with_for_update(of=Membership)
    role = db.scalar(membership)
    if role is None:
        raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
    return role


def service_cursor(request: Request, user_id: UUID, tenant_id: UUID, last_id: UUID) -> str:
    signature = digest(request, "service-cursor", f"{user_id}:{tenant_id}:{last_id}")
    return base64.urlsafe_b64encode(last_id.bytes + bytes.fromhex(signature)).decode()


def parse_service_cursor(request: Request, user_id: UUID, tenant_id: UUID, cursor: str) -> UUID:
    try:
        raw = base64.b64decode(cursor, altchars=b"-_", validate=True)
        last_id = UUID(bytes=raw[:16])
        if len(raw) != 48 or not hmac.compare_digest(
            service_cursor(request, user_id, tenant_id, last_id), cursor,
        ):
            raise ValueError("Invalid cursor")
    except (ValueError, binascii.Error) as exc:
        raise ApiError(422, "INVALID_CURSOR", "Pagination cursor is invalid.") from exc
    return last_id


@app.get(f"{API}/services", operation_id="listServices", responses=SERVICE_ERRORS)
def list_services(
    request: Request, user_id: Principal, db: Database, tenant_id: TenantSelector,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    cursor: Annotated[str | None, Query(max_length=64)] = None,
) -> ServicePage:
    service_role(db, tenant_id, user_id)
    query = select(Service).where(Service.tenant_id == tenant_id).order_by(Service.id)
    if cursor is not None:
        query = query.where(Service.id > parse_service_cursor(request, user_id, tenant_id, cursor))
    rows = list(db.scalars(query.limit(limit + 1)))
    return ServicePage(
        items=[ServiceResponse.model_validate(row) for row in rows[:limit]],
        next_cursor=service_cursor(request, user_id, tenant_id, rows[limit - 1].id)
        if len(rows) > limit else None,
    )


@app.post(f"{API}/services", status_code=201, operation_id="createService", responses=SERVICE_ERRORS)
def create_service(
    payload: CreateService, user_id: Principal, db: Database, tenant_id: TenantSelector,
) -> ServiceResponse:
    if service_role(db, tenant_id, user_id) not in {"owner", "manager"}:
        raise ApiError(403, "PERMISSION_DENIED", "Permission denied.")
    service = Service(id=uuid4(), tenant_id=tenant_id, **payload.model_dump())
    db.add(service)
    db.flush()
    response = ServiceResponse.model_validate(service)
    db.commit()
    return response


def configure_schedule() -> None:
    from fastapi.middleware.cors import CORSMiddleware

    from .dependent_profiles import install_dependent_routes
    from .schedule_api import install_schedule_routes
    from .schedule_disruptions import install_disruption_routes
    from .incident_proposal_status import install_incident_proposal_status_routes
    from .schedule_events import install_schedule_event_routes

    # Same-origin production deployment remains the default. Only loopback previews
    # may use direct cross-origin calls when development is explicitly selected.
    if os.environ.get("SMARTQUEUE_ENV") == "development":
        app.add_middleware(CORSMiddleware, allow_origins=["http://127.0.0.1:3000", "http://localhost:3000",
                                                        "http://127.0.0.1:8081", "http://localhost:8081"],
                           allow_methods=["GET", "POST", "PATCH", "PUT"],
                           allow_headers=["Authorization", "Content-Type", "X-Tenant-ID", "Idempotency-Key",
                                          WEB_HEADER, SESSION_HEADER],
                           allow_credentials=True, expose_headers=["Retry-After", "X-Media-Preview-Token"])
    from .appointment_closures import install_appointment_closure_routes
    from .appointment_offers import install_appointment_offer_routes
    from .appointment_queue_policy import install_appointment_queue_policy_routes
    from .branch_travel_api import install_branch_travel_routes
    from .appointment_recovery import install_appointment_recovery_routes
    from .appointment_waitlist_api import install_appointment_waitlist_routes
    from .counter_api import install_counter_routes
    from .discovery_api import install_discovery_routes
    from .group_lifecycle_api import install_group_lifecycle_routes
    from .kiosk_api import install_kiosk_routes
    from .live_queue_api import install_live_queue_routes
    from .locations_api import install_location_routes
    from .media_cover_api import install_media_cover_routes
    from .media_gallery_api import install_test_gallery_routes
    from .mobile_push import install_mobile_push_routes
    from .media_intake_api import install_media_intake_routes
    from .media_purge_api import install_test_purge_route
    from .media_review_api import install_private_media_review_routes
    from .privileged_mfa_enrollment_api import install_privileged_mfa_routes
    from .business_verification_api import install_business_verification_routes
    from .business_verification_review_api import install_business_verification_review_routes
    from .professional_verification_api import install_professional_verification_routes
    from .platform_admin_businesses_api import install_platform_admin_businesses
    from .onboarding_preparation_api import install_onboarding_preparation_routes
    from .platform_admin_overview_api import install_platform_admin_overview
    from .platform_admin_subscription_status_api import install_platform_admin_subscription_status
    from .service_mode_api import install_service_mode_routes
    from .staff_api import install_staff_routes
    from .ticket_reference_api import install_ticket_reference_routes
    from .waiting_room_api import install_waiting_room_routes

    install_discovery_routes(app)
    install_group_lifecycle_routes(app)
    install_appointment_waitlist_routes(app)
    install_appointment_offer_routes(app)
    install_appointment_recovery_routes(app)
    install_disruption_routes(app)
    install_incident_proposal_status_routes(app)
    install_appointment_closure_routes(app)
    install_staff_routes(app)
    install_counter_routes(app)
    install_live_queue_routes(app)
    install_location_routes(app)
    install_media_intake_routes(app)
    install_mobile_push_routes(app)
    install_private_media_review_routes(app)
    install_media_cover_routes(app)
    install_test_gallery_routes(app)
    install_test_purge_route(app)
    install_privileged_mfa_routes(app)
    install_appointment_queue_policy_routes(app)
    install_branch_travel_routes(app)
    install_business_verification_routes(app)
    install_business_verification_review_routes(app)
    install_platform_admin_overview(app)
    install_platform_admin_businesses(app)
    install_onboarding_preparation_routes(app)
    install_platform_admin_subscription_status(app)
    install_professional_verification_routes(app)
    install_service_mode_routes(app)
    install_waiting_room_routes(app)
    install_kiosk_routes(app)
    install_ticket_reference_routes(app)
    install_schedule_routes(app)
    install_dependent_routes(app)
    install_schedule_event_routes(app)


configure_schedule()
