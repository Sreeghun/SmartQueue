"""Shared authorization and business state for disposable platform admin reads."""

import os
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import Request
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import case
from sqlalchemy.orm import Session

from .business_verification import verification_requests, verification_test_decisions
from .environment import runtime_environment
from .platform_admin_policy import AuthenticatedAccount, PlatformAction, VerifiedPlatformGrant, platform_action_allowed
from .web_session import web_cookie_name

VerificationStatus = Literal["verified", "pending", "rejected", "notSubmitted"]


def verification_bucket():
    decision = verification_test_decisions.c.decision
    return case(
        (decision == "approved", "verified"), (decision == "rejected", "rejected"),
        (verification_requests.c.tenant_id.is_not(None), "pending"), else_="notSubmitted",
    )


def require_local_platform_read(
    request: Request, db: Session, credentials: HTTPAuthorizationCredentials | None,
    *, flag: str, account_setting: str, action: PlatformAction,
) -> AuthenticatedAccount:
    from .main import AUTH_ERROR, ApiError, access_session, browser_access

    url = request.app.state.engine.url
    if (runtime_environment() not in {"test", "development"} or os.environ.get(flag) != "true"
            or url.drivername != "postgresql+psycopg" or url.database != "smartqueue_test"
            or url.host not in {"127.0.0.1", "::1"} or url.query):
        raise ApiError(404, "NOT_FOUND", "Not found.")
    try:
        allowed_account = UUID(os.environ.get(account_setting, ""))
    except ValueError:
        raise ApiError(404, "NOT_FOUND", "Not found.") from None
    if credentials is None:
        if web_cookie_name() not in request.cookies:
            raise ApiError(401, "INVALID_SESSION", AUTH_ERROR)
        session = browser_access(request, db)
    else:
        bearer_session = access_session(db, request.app.state.secret, credentials.credentials)
        if bearer_session is None:
            raise ApiError(401, "INVALID_SESSION", AUTH_ERROR)
        session = bearer_session
    principal = AuthenticatedAccount(session.user_id, session.id)
    if not platform_action_allowed(
        principal=principal,
        grant=VerifiedPlatformGrant(allowed_account, allowed_account, 1, True, frozenset({action})),
        action=action, now=datetime.now(UTC),
    ):
        raise ApiError(403, "FORBIDDEN", "Platform access is not granted.")
    return principal
