"""Aggregate overview for a strictly disposable, explicitly authorized local database."""

from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated

from fastapi import Depends, FastAPI, Request, Response
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import Date, and_, case, cast, func, select

from .business_verification import verification_requests, verification_test_decisions
from .models import Tenant
from .platform_admin_local import require_local_platform_read, verification_bucket
from .platform_admin_policy import PlatformAction
from .schemas import ApiSchema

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
    from .main import BEARER, Database

    @app.get(PATH)
    def overview(
        request: Request, response: Response, db: Database,
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER)],
    ) -> LocalOverview:
        require_local_platform_read(
            request, db, credentials, flag="SMARTQUEUE_ENABLE_PLATFORM_OVERVIEW_TEST",
            account_setting="SMARTQUEUE_PLATFORM_OVERVIEW_TEST_ACCOUNT_ID",
            action=PlatformAction.COUNT_REGISTERED_BUSINESSES,
        )
        now = datetime.now(UTC)
        first_day = now.date() - timedelta(days=TREND_DAYS - 1)
        lower = datetime.combine(first_day, time.min, UTC)
        upper = datetime.combine(now.date() + timedelta(days=1), time.min, UTC)
        # Aggregate in one PostgreSQL statement so totals and trend share a snapshot.
        # The test decision table has at most one terminal decision per request.
        bucket = verification_bucket()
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
