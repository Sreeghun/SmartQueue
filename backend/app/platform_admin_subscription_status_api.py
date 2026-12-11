"""Synthetic platform-wide subscription counts; no writes or billing operations."""

import os
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import Depends, FastAPI, Request
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import create_engine, func, select
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError, SQLAlchemyError
from sqlalchemy.pool import NullPool

from .platform_admin_local import require_local_platform_read
from .platform_admin_policy import PlatformAction
from .schemas import ApiSchema, UtcTimestamp
from .subscription_entitlement import GRACE_PERIOD
from .subscription_settlement_ledger import DATABASE, entitlements

PATH = "/api/v1/platform/admin/subscription-status"
LEDGER_URL_SETTING = "SMARTQUEUE_PLATFORM_SUBSCRIPTION_STATUS_TEST_LEDGER_URL"


class SubscriptionStatusOverview(ApiSchema):
    asOf: UtcTimestamp
    active: int
    grace: int
    expired: int
    noPaidPeriod: int
    activeExpiringWithinSevenDays: int


def install_platform_admin_subscription_status(app: FastAPI) -> None:
    from .main import BEARER, ApiError, Database

    @app.get(PATH)
    def subscription_status(
        request: Request, db: Database,
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER)],
    ) -> SubscriptionStatusOverview:
        require_local_platform_read(
            request, db, credentials, flag="SMARTQUEUE_ENABLE_PLATFORM_SUBSCRIPTION_STATUS_TEST",
            account_setting="SMARTQUEUE_PLATFORM_SUBSCRIPTION_STATUS_TEST_ACCOUNT_ID",
            action=PlatformAction.READ_SUBSCRIPTION_STATUS,
        )
        try:
            url = make_url(os.environ.get(LEDGER_URL_SETTING, ""))
        except (ArgumentError, ValueError):
            raise ApiError(404, "NOT_FOUND", "Not found.") from None
        if (url.drivername != "postgresql+psycopg" or url.database != DATABASE
                or url.host not in {"127.0.0.1", "::1"} or url.query):
            raise ApiError(404, "NOT_FOUND", "Not found.")
        # One read-only statement and a bounded, short-lived connection. This
        # handler never creates a ledger, joins tenant records, or infers revenue.
        engine = create_engine(url, poolclass=NullPool, connect_args={
            "connect_timeout": 3, "options": "-c default_transaction_read_only=on -c statement_timeout=3000",
        })
        now = datetime.now(UTC)
        grace_lower = now - GRACE_PERIOD
        paid = entitlements.c.paid_through
        query = select(
            func.count().filter(paid > now),
            func.count().filter(paid <= now, paid > grace_lower),
            func.count().filter(paid <= grace_lower),
            func.count().filter(paid.is_(None)),
            func.count().filter(paid > now, paid <= now + timedelta(days=7)),
        ).select_from(entitlements)
        try:
            with engine.connect() as ledger:
                active, grace, expired, no_paid_period, expiring = ledger.execute(query).one()
        except SQLAlchemyError:
            raise ApiError(503, "SUBSCRIPTION_STATUS_UNAVAILABLE", "Subscription status is unavailable.") from None
        finally:
            engine.dispose()
        return SubscriptionStatusOverview(
            asOf=now, active=active, grace=grace, expired=expired, noPaidPeriod=no_paid_period,
            activeExpiringWithinSevenDays=expiring,
        )
