"""Disposable PostgreSQL acceptance for the aggregate platform overview."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.business_verification import verification_requests, verification_reviewers, verification_test_decisions
from app.main import access_session
from app.models import Tenant
from app.platform_admin_overview_api import PATH
from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def account_id(c, headers):
    with Session(c.app.state.engine) as db:
        session = access_session(db, c.app.state.secret, headers["Authorization"].removeprefix("Bearer "))
        assert session is not None
        return session.user_id


def test_platform_overview_requires_explicit_active_account_and_local_mode(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    reviewer, admin = login(c), login(c)
    reviewer_id = account_id(c, reviewer)
    with Session(c.app.state.engine) as db, db.begin():
        db.execute(verification_reviewers.insert().values(user_id=reviewer_id))
    assert c.get(PATH, headers=admin).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PLATFORM_OVERVIEW_TEST", "true")
    monkeypatch.setenv("SMARTQUEUE_PLATFORM_OVERVIEW_TEST_ACCOUNT_ID", "not-a-uuid")
    assert c.get(PATH, headers=admin).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_PLATFORM_OVERVIEW_TEST_ACCOUNT_ID", str(account_id(c, admin)))
    assert c.get(PATH).status_code == 401
    assert c.get(PATH, headers=owner).status_code == 403
    assert c.get(PATH, headers=reviewer).status_code == 403
    assert c.get(PATH, headers=admin).status_code == 200
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    assert c.get(PATH, headers=admin).status_code == 404
    monkeypatch.setenv("SMARTQUEUE_ENV", "development")
    assert c.get(PATH, headers=admin).status_code == 200
    assert c.post("/api/v1/auth/logout", headers=admin).status_code == 200
    assert c.get(PATH, headers=admin).status_code == 401


def test_platform_overview_counts_real_registrations_with_exclusive_utc_trend(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    admin = login(c)
    admin_id = account_id(c, admin)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PLATFORM_OVERVIEW_TEST", "true")
    monkeypatch.setenv("SMARTQUEUE_PLATFORM_OVERVIEW_TEST_ACCOUNT_ID", str(admin_id))
    before = c.get(PATH, headers=admin).json()
    now = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    first_day = now - timedelta(days=89)
    for stage, registered_at in (
        ("notSubmitted", first_day - timedelta(microseconds=1)),
        ("pending", first_day),
        ("verified", now - timedelta(microseconds=1)),
        ("rejected", now),
    ):
        owner = login(c)
        registered = c.post("/api/v1/business-applications", headers=owner, json={
            "name": f"Secret fixture {stage}", "slug": f"qa-{uuid4().hex}", "category": "salon",
        })
        assert registered.status_code == 201, registered.text
        tenant_id = UUID(registered.json()["id"])
        owner_id = account_id(c, owner)
        with Session(c.app.state.engine) as db, db.begin():
            tenant = db.get(Tenant, tenant_id)
            assert tenant is not None
            tenant.created_at = registered_at
            if stage != "notSubmitted":
                db.execute(verification_requests.insert().values(
                    tenant_id=tenant_id, requested_by=owner_id, business_name=tenant.name,
                    business_slug=tenant.slug, business_category=tenant.category,
                ))
            if stage in ("verified", "rejected"):
                db.execute(verification_test_decisions.insert().values(
                    tenant_id=tenant_id, reviewed_by=admin_id,
                    decision="approved" if stage == "verified" else "rejected",
                    reason="details_confirmed" if stage == "verified" else "details_mismatch",
                ))

    response = c.get(PATH, headers=admin)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    overview = response.json()
    assert set(overview) == {"registeredBusinesses", "verification", "registrationTrend", "subscriptions", "verificationWorkload"}
    assert overview["subscriptions"] is None
    assert overview["registeredBusinesses"] - before["registeredBusinesses"] == 4
    assert overview["registeredBusinesses"] == sum(overview["verification"].values())
    assert overview["verification"] == {stage: count + 1 for stage, count in before["verification"].items()}
    trend = {point["day"]: point["count"] for point in overview["registrationTrend"]}
    baseline = {point["day"]: point["count"] for point in before["registrationTrend"]}
    assert len(trend) == 90
    changed = {day: count - baseline[day] for day, count in trend.items() if count != baseline[day]}
    assert changed == {first_day.date().isoformat(): 1, (now - timedelta(days=1)).date().isoformat(): 1,
                       now.date().isoformat(): 1}
    assert all(set(point) == {"day", "count"} for point in overview["registrationTrend"])


def test_verification_workload_distinguishes_absent_zero_and_measured_durations(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app import platform_admin_overview_api

    c = schedule_client
    admin = login(c)
    admin_id = account_id(c, admin)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PLATFORM_OVERVIEW_TEST", "true")
    monkeypatch.setenv("SMARTQUEUE_PLATFORM_OVERVIEW_TEST_ACCOUNT_ID", str(admin_id))
    as_of = datetime(2014, 4, 1, 18, 30, tzinfo=UTC)
    period_start = as_of - timedelta(days=90)

    class FixedClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return as_of.astimezone(tz)

    monkeypatch.setattr(platform_admin_overview_api, "datetime", FixedClock)

    def read():
        response = c.get(PATH, headers=admin)
        assert response.status_code == 200, response.text
        return response.json()["verificationWorkload"]

    def record(submitted, decided=None):
        owner = login(c)
        owner_id = account_id(c, owner)
        registration = c.post("/api/v1/business-applications", headers=owner, json={
            "name": "Local workload fixture", "slug": f"qa-{uuid4().hex}", "category": "salon",
        })
        assert registration.status_code == 201, registration.text
        tenant_id = UUID(registration.json()["id"])
        with Session(c.app.state.engine) as db, db.begin():
            db.execute(verification_requests.insert().values(
                tenant_id=tenant_id, requested_by=owner_id, submitted_at=submitted,
                business_name="Synthetic", business_slug=f"qa-{uuid4().hex}", business_category="salon",
            ))
            if decided is not None:
                db.execute(verification_test_decisions.insert().values(
                    tenant_id=tenant_id, reviewed_by=admin_id, decided_at=decided,
                    decision="approved", reason="details_confirmed",
                ))

    empty = read()
    assert empty == {
        "periodStart": period_start.isoformat().replace("+00:00", "Z"),
        "asOf": as_of.isoformat().replace("+00:00", "Z"),
        "completedInPeriod": 0, "medianTurnaroundSeconds": None,
        "pendingAsOfEnd": 0, "oldestPendingSeconds": None,
    }
    record(period_start, period_start)
    zero = read()
    assert (zero["completedInPeriod"], zero["medianTurnaroundSeconds"]) == (1, 0)

    record(period_start - timedelta(seconds=3, milliseconds=500), period_start)
    record(period_start - timedelta(days=1), period_start - timedelta(microseconds=1))
    record(as_of - timedelta(seconds=1), as_of)
    record(period_start - timedelta(days=10))
    record(as_of)
    measured = read()
    assert (measured["completedInPeriod"], measured["medianTurnaroundSeconds"]) == (2, 1)
    assert (measured["pendingAsOfEnd"], measured["oldestPendingSeconds"]) == (2, 100 * 86400)
    record(as_of - timedelta(seconds=1), as_of - timedelta(seconds=2))
    assert read() is None
