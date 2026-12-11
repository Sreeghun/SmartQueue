"""Subscription status acceptance with independent local auth and ledger databases."""

from datetime import UTC, datetime, timedelta
from socket import AF_INET, SOCK_STREAM, socket
from uuid import uuid4

import pytest
from sqlalchemy import MetaData
from sqlalchemy.engine import make_url
from sqlalchemy.schema import CreateSchema, DropSchema

from app import platform_admin_subscription_status_api as status_api
from app.subscription_settlement_ledger import entitlements
from test_platform_admin_overview_api import account_id
from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_subscription_settlement_ledger import ledger as ledger_fixture

schedule_client = booking_fixture
ledger = ledger_fixture
FLAG = "SMARTQUEUE_ENABLE_PLATFORM_SUBSCRIPTION_STATUS_TEST"
ACCOUNT = "SMARTQUEUE_PLATFORM_SUBSCRIPTION_STATUS_TEST_ACCOUNT_ID"


@pytest.fixture
def isolated_status_ledger(ledger, monkeypatch):
    # These endpoints intentionally count the whole ledger. Give each aggregate
    # test its own schema while keeping the real URL, role, read-only connection,
    # counting SQL and authorization exercised. Never clear the shared fixture's
    # public ledger; other tests may have already populated it.
    engine, _ = ledger
    schema = "status_" + uuid4().hex
    table = entitlements.to_metadata(MetaData(), schema=schema)
    with engine.begin() as db:
        db.execute(CreateSchema(schema))
        table.create(db)
    monkeypatch.setattr(status_api, "entitlements", table)
    try:
        yield engine, table
    finally:
        with engine.begin() as db:
            db.execute(DropSchema(schema, cascade=True))


def test_uses_separate_authority_and_distinguishes_unavailable_from_zero(schedule_client, isolated_status_ledger, monkeypatch):
    c = schedule_client
    engine, _ = isolated_status_ledger
    admin = login(c)
    owner, _ = setup(c)
    directory = login(c)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PLATFORM_BUSINESSES_TEST", "true")
    monkeypatch.setenv("SMARTQUEUE_PLATFORM_BUSINESSES_TEST_ACCOUNT_ID", str(account_id(c, directory)))
    monkeypatch.setenv(status_api.LEDGER_URL_SETTING, engine.url.render_as_string(hide_password=False))
    assert c.get(status_api.PATH, headers=admin).status_code == 404
    monkeypatch.setenv(FLAG, "true")
    monkeypatch.setenv(ACCOUNT, str(account_id(c, admin)))
    assert c.get(status_api.PATH).status_code == 401
    assert c.get(status_api.PATH, headers=owner).status_code == 403
    assert c.get(status_api.PATH, headers=directory).status_code == 403
    ok = c.get(status_api.PATH, headers=admin)
    assert ok.status_code == 200, ok.text
    assert ok.headers["cache-control"] == "private, no-store"
    assert ok.json() | {"asOf": None} == {"asOf": None, "active": 0, "grace": 0, "expired": 0, "noPaidPeriod": 0,
                                          "activeExpiringWithinSevenDays": 0}
    valid = engine.url.render_as_string(hide_password=False)
    for invalid in (make_url(valid).set(database="smartqueue_test").render_as_string(hide_password=False),
                    "postgresql+psycopg://127.0.0.1:invalid/winterfell_platform_ledger_test"):
        monkeypatch.setenv(status_api.LEDGER_URL_SETTING, invalid)
        assert c.get(status_api.PATH, headers=admin).status_code == 404
    with socket(AF_INET, SOCK_STREAM) as unlistening:
        unlistening.bind(("127.0.0.1", 0))
        unreachable = make_url(valid).set(port=unlistening.getsockname()[1]).render_as_string(hide_password=False)
        monkeypatch.setenv(status_api.LEDGER_URL_SETTING, unreachable)
        unavailable = c.get(status_api.PATH, headers=admin)
        assert unavailable.status_code == 503
        assert unavailable.json()["code"] == "SUBSCRIPTION_STATUS_UNAVAILABLE"
    monkeypatch.setenv(status_api.LEDGER_URL_SETTING, valid)
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    assert c.get(status_api.PATH, headers=admin).status_code == 404


def test_paid_through_and_exact_elapsed_grace_boundaries_in_real_ledger(schedule_client, isolated_status_ledger, monkeypatch):
    c = schedule_client
    engine, table = isolated_status_ledger
    admin = login(c)
    monkeypatch.setenv(FLAG, "true")
    monkeypatch.setenv(ACCOUNT, str(account_id(c, admin)))
    monkeypatch.setenv(status_api.LEDGER_URL_SETTING, engine.url.render_as_string(hide_password=False))
    # Spans a U.S. DST change; elapsed hours, not the DB session's calendar, count.
    now = datetime(2031, 3, 11, 16, tzinfo=UTC)
    tick = timedelta(microseconds=1)
    boundary = now - timedelta(hours=72)
    seven_days = now + timedelta(days=7)

    class FixedClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return now.astimezone(tz)

    monkeypatch.setattr(status_api, "datetime", FixedClock)
    with engine.begin() as db:
        db.execute(table.insert(), [
            {"tenant_id": uuid4(), "paid_through": term}
            for term in (now + tick, seven_days, seven_days + tick, now,
                         boundary + tick, boundary, boundary - tick, None)
        ])
    response = c.get(status_api.PATH, headers=admin)
    assert response.status_code == 200, response.text
    assert response.json() == {
        "asOf": "2031-03-11T16:00:00Z", "active": 3, "grace": 2, "expired": 2, "noPaidPeriod": 1,
        "activeExpiringWithinSevenDays": 2,
    }
