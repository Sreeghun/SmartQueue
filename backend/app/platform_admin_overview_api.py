"""Aggregate overview for a strictly disposable, explicitly authorized local database."""

from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated

from fastapi import Depends, FastAPI, Request, Response
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import BigInteger, Date, DateTime, and_, case, cast, extract, func, literal, or_, select, true

from .business_verification import verification_requests, verification_test_decisions
from .models import Tenant
from .platform_admin_local import require_local_platform_read, verification_bucket
from .platform_admin_policy import PlatformAction
from .schemas import ApiSchema, UtcTimestamp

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


class VerificationWorkload(ApiSchema):
    periodStart: UtcTimestamp
    asOf: UtcTimestamp
    completedInPeriod: int
    medianTurnaroundSeconds: int | None
    pendingAsOfEnd: int
    oldestPendingSeconds: int | None


class LocalOverview(ApiSchema):
    registeredBusinesses: int
    verification: VerificationTotals
    registrationTrend: list[RegistrationPoint]
    subscriptions: None = None
    verificationWorkload: VerificationWorkload | None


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
        counts = (
            select(bucket.label("state"), day.label("registered_on"), func.count().label("registrations"))
            .select_from(Tenant)
            .outerjoin(verification_requests, verification_requests.c.tenant_id == Tenant.id)
            .outerjoin(verification_test_decisions, verification_test_decisions.c.tenant_id == Tenant.id)
            .group_by(bucket, day)
            .subquery()
        )
        period_start = now - timedelta(days=TREND_DAYS)
        submitted = verification_requests.c.submitted_at
        decided = verification_test_decisions.c.decided_at
        completed = and_(decided >= period_start, decided < now)
        pending = and_(submitted < now, or_(decided.is_(None), decided >= now))
        duration = extract("epoch", decided - submitted)
        age = extract("epoch", literal(now, type_=DateTime(timezone=True)) - submitted)
        workload = (
            select(
                func.count().filter(decided < submitted).label("incoherent"),
                func.count().filter(completed).label("completed"),
                cast(func.floor(func.percentile_cont(0.5).within_group(duration).filter(completed)), BigInteger)
                .label("median_seconds"),
                func.count().filter(pending).label("pending"),
                cast(func.floor(func.max(age).filter(pending)), BigInteger).label("oldest_seconds"),
            )
            .select_from(verification_requests)
            .outerjoin(verification_test_decisions, verification_test_decisions.c.tenant_id == verification_requests.c.tenant_id)
            .subquery()
        )
        query = select(counts, workload).select_from(workload.outerjoin(counts, true()))
        buckets = {"verified": 0, "pending": 0, "rejected": 0, "notSubmitted": 0}
        trend = {first_day + timedelta(days=index): 0 for index in range(TREND_DAYS)}
        metrics = None
        for state, registered_on, count, incoherent, completed_count, median, pending_count, oldest in db.execute(query):
            if not incoherent and metrics is None:
                metrics = VerificationWorkload(
                    periodStart=period_start, asOf=now, completedInPeriod=completed_count,
                    medianTurnaroundSeconds=median, pendingAsOfEnd=pending_count, oldestPendingSeconds=oldest,
                )
            if state is not None:
                buckets[state] += count
            if registered_on is not None:
                trend[registered_on] += count
        response.headers["Cache-Control"] = "private, no-store"
        return LocalOverview(
            registeredBusinesses=sum(buckets.values()),
            verificationWorkload=metrics,
            verification=VerificationTotals.model_validate(buckets),
            registrationTrend=[RegistrationPoint(day=when, count=count) for when, count in trend.items()],
        )
