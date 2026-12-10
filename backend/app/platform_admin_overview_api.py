"""Aggregate overview for a strictly disposable, explicitly authorized local database."""

import os
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Request, Response
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import Date, and_, case, cast, func, select

from .business_verification import verification_requests, verification_test_decisions
from .environment import runtime_environment
from .models import Tenant
from .platform_admin_policy import (
    AuthenticatedAccount,
    PlatformAction,
    VerifiedPlatformGrant,
    platform_action_allowed,
)
from .schemas import ApiSchema
from .web_session import web_cookie_name

PATH = "/api/v1/platform/admin/overview"
TREND_DAYS = 90


class VerificationTotals(ApiSchema):
    verified: int
    pending: int
    rejected: int
    notSubmitted: int


class RegistrationPoint(ApiSchema):
    day: date
    count: int


class LocalOverview(ApiSchema):
    registeredBusinesses: int
    verification: VerificationTotals
    registrationTrend: list[RegistrationPoint]
    subscriptions: None = None


def install_platform_admin_overview(app: FastAPI) -> None:
    from .main import AUTH_ERROR, BEARER, ApiError, Database, access_session, browser_access

    @app.get(PATH)
    def overview(
        request: Request, response: Response, db: Database,
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER)],
    ) -> LocalOverview:
        url = request.app.state.engine.url
        if (runtime_environment() not in {"test", "development"}
                or os.environ.get("SMARTQUEUE_ENABLE_PLATFORM_OVERVIEW_TEST") != "true"
                or url.drivername != "postgresql+psycopg" or url.database != "smartqueue_test"
                or url.host not in {"127.0.0.1", "::1"} or url.query):
            raise ApiError(404, "NOT_FOUND", "Not found.")
        try:
            allowed_account = UUID(os.environ.get("SMARTQUEUE_PLATFORM_OVERVIEW_TEST_ACCOUNT_ID", ""))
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
        now = datetime.now(UTC)
        action = PlatformAction.COUNT_REGISTERED_BUSINESSES
        if not platform_action_allowed(
            principal=AuthenticatedAccount(session.user_id, session.id),
            grant=VerifiedPlatformGrant(allowed_account, allowed_account, 1, True, frozenset({action})),
            action=action, now=now,
        ):
            raise ApiError(403, "FORBIDDEN", "Platform overview access is not granted.")
        first_day = now.date() - timedelta(days=TREND_DAYS - 1)
        lower = datetime.combine(first_day, time.min, UTC)
        upper = datetime.combine(now.date() + timedelta(days=1), time.min, UTC)
        # Aggregate in one PostgreSQL statement so totals and trend share a snapshot.
        # The test decision table has at most one terminal decision per request.
        decision = verification_test_decisions.c.decision
        bucket = case(
            (decision == "approved", "verified"), (decision == "rejected", "rejected"),
            (verification_requests.c.tenant_id.is_not(None), "pending"), else_="notSubmitted",
        )
        day = case(
            (and_(Tenant.created_at >= lower, Tenant.created_at < upper),
             cast(func.timezone("UTC", Tenant.created_at), Date)),
        )
        query = (
            select(bucket, day, func.count())
            .select_from(Tenant)
            .outerjoin(verification_requests, verification_requests.c.tenant_id == Tenant.id)
            .outerjoin(verification_test_decisions, verification_test_decisions.c.tenant_id == Tenant.id)
            .group_by(bucket, day)
        )
        buckets = {"verified": 0, "pending": 0, "rejected": 0, "notSubmitted": 0}
        trend = {first_day + timedelta(days=index): 0 for index in range(TREND_DAYS)}
        for state, registered_on, count in db.execute(query):
            buckets[state] += count
            if registered_on is not None:
                trend[registered_on] += count
        response.headers["Cache-Control"] = "private, no-store"
        return LocalOverview(
            registeredBusinesses=sum(buckets.values()),
            verification=VerificationTotals.model_validate(buckets),
            registrationTrend=[RegistrationPoint(day=when, count=count) for when, count in trend.items()],
        )
