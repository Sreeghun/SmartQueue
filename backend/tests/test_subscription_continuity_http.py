"""TestClient-only HTTP acceptance for exact post-grace appointment continuity."""

import os
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.engine import make_url

from app.main import ApiError, Database, Principal, TenantSelector, service_role
from app.models import ScheduleBooking, ScheduleSlot
from app.subscription_appointment_continuity import (
    ContinuityAppointment,
    ContinuityStaff,
    ContinuityTerm,
    allows_continuity_lookup,
)
from app.subscription_entitlement import GRACE_PERIOD
from app.subscription_reconciliation import SettlementDecision
from app.subscription_settlement_ledger import DATABASE, entitlements
from test_customer_reschedule import book, slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup
from test_service_modes import _member
from test_subscription_settlement_ledger import ledger as ledger_fixture, seed, snapshot

ledger = ledger_fixture
schedule_client = schedule_fixture

PATH = "/api/v1/test/reception-continuity"
PRIVATE = {"Cache-Control": "private, no-store"}


def harness(
    existing: TestClient, clock: Callable[[], datetime], term_for: Callable[[UUID], ContinuityTerm | None],
) -> FastAPI:
    # Do not mutate or mount the application used in production.
    engine = existing.app.state.engine
    url = engine.url
    if (os.environ.get("SMARTQUEUE_ENV") != "test" or url.drivername != "postgresql+psycopg"
            or url.database != "smartqueue_test" or url.host not in {"127.0.0.1", "::1"} or url.query):
        raise ValueError("The continuity HTTP harness requires a disposable loopback test database.")
    app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)
    app.state.engine = engine
    app.state.secret = existing.app.state.secret

    @app.middleware("http")
    async def prevent_caching(request: Request, next_response: Callable[[Request], Awaitable[Response]]) -> Response:
        response = await next_response(request)
        response.headers.update(PRIVATE)
        return response

    @app.exception_handler(ApiError)
    async def denied(_request: Request, error: ApiError) -> JSONResponse:
        # Match unknown, foreign and ineligible booking projections; disclose no row.
        body = {"code": "INVALID_SESSION" if error.status == 401 else "RESOURCE_NOT_FOUND"}
        return JSONResponse(body, status_code=401 if error.status == 401 else 404, headers=PRIVATE)

    def unavailable() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    @app.get(PATH + "/{appointment_id}")
    def lookup(
        appointment_id: UUID, user_id: Principal, tenant_id: TenantSelector, db: Database, response: Response,
    ) -> dict[str, str]:
        role = service_role(db, tenant_id, user_id)
        if role not in {"owner", "manager", "receptionist"}:
            raise unavailable()
        term = term_for(tenant_id)
        if term is None:
            raise unavailable()

        row = db.execute(select(
            ScheduleBooking.id, ScheduleBooking.tenant_id, ScheduleBooking.created_at, ScheduleBooking.status,
            ScheduleSlot.allocation,
        ).join(ScheduleSlot, (ScheduleSlot.tenant_id == ScheduleBooking.tenant_id)
               & (ScheduleSlot.id == ScheduleBooking.slot_id)).where(
            ScheduleBooking.tenant_id == tenant_id, ScheduleBooking.id == appointment_id,
        )).one_or_none()
        appointment = ContinuityAppointment(row.id, row.tenant_id, row.created_at.astimezone(UTC),
                                             row.status, row.allocation) if row is not None else None
        if not allows_continuity_lookup(
            session_account_id=user_id, tenant_id=tenant_id, appointment_id=appointment_id,
            staff=ContinuityStaff(user_id, tenant_id, role, True, True), term=term,
            appointment=appointment, now=clock(),
        ):
            raise unavailable()
        response.headers.update(PRIVATE)
        return {"status": "confirmed"}

    return app


def require_disposable_databases() -> None:
    for name, database in (("TEST_DATABASE_URL", "smartqueue_test"), ("TEST_PLATFORM_LEDGER_URL", DATABASE)):
        value = os.environ.get(name)
        if not value:
            pytest.skip("Requires loopback synthetic scheduling and ledger databases.")
        url = make_url(value)
        assert (url.drivername, url.database) == ("postgresql+psycopg", database)
        assert url.host in {"127.0.0.1", "::1"} and not url.query


def test_exact_http_continuity_is_private_and_only_works_in_harness(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch,
) -> None:
    require_disposable_databases()

    app_client = request.getfixturevalue("schedule_client")
    engine, repository = request.getfixturevalue("ledger")
    owner, ids = setup(app_client)
    other_owner, _ = setup(app_client)
    customer = login(app_client)
    tenant = UUID(owner["X-Tenant-ID"])
    start = (datetime.now(UTC) + timedelta(days=5)).replace(second=0, microsecond=0)
    cutoff = start + timedelta(minutes=15)
    term_end = cutoff - GRACE_PERIOD
    # The separate ledger fixture requires an existing entitlement row for seeded terms.
    with engine.begin() as db:
        db.execute(entitlements.insert().values(tenant_id=tenant))
    payment = seed(engine, tenant, expected=None, next_term=term_end)
    original = book(app_client, customer, slot(app_client, owner, ids, start))
    assert original["status"] == "confirmed"
    path = f"{PATH}/{original['id']}"

    def term_for(tenant_id: UUID) -> ContinuityTerm | None:
        if tenant_id != tenant:
            return None
        paid, capture, audits = snapshot(engine, payment)
        verified = paid is not None and capture == 1 and len(audits) == 1 and audits[0][1] == paid
        return ContinuityTerm(tenant, True, False, verified, paid.astimezone(UTC) if paid is not None else None)

    now = cutoff
    with TestClient(harness(app_client, lambda: now, term_for)) as http:
        assert app_client.get(path, headers=owner).status_code == 404  # no application registration
        assert http.get(path, headers=owner).status_code == 404  # unpaid
        assert repository.settle(payment) is SettlementDecision.ACCEPT
        now = cutoff - timedelta(seconds=1)
        assert http.get(path, headers=owner).status_code == 404  # normal workspace, not continuity
        assert http.get(path, headers=owner, params={"now": cutoff.isoformat()}).status_code == 404
        now = cutoff
        response = http.get(path, headers=owner)
        assert response.status_code == 200
        assert response.headers["cache-control"] == PRIVATE["Cache-Control"]
        assert response.json() == {"status": "confirmed"}

        wrong_owner = other_owner | {"X-Tenant-ID": str(tenant)}
        not_staff = customer | {"X-Tenant-ID": str(tenant)}
        for attempted_path, actor in ((path, wrong_owner), (path, not_staff), (path, other_owner),
                                      (f"{PATH}/{uuid4()}", owner)):
            denied = http.get(attempted_path, headers=actor)
            assert denied.status_code == 404
            assert denied.headers["cache-control"] == PRIVATE["Cache-Control"]
            assert denied.json() == {"code": "RESOURCE_NOT_FOUND"}
        assert http.get(path, headers={"X-Tenant-ID": str(tenant)}).status_code == 401
        assert http.get(PATH, headers=owner).status_code == 404
        assert http.post(path, headers=owner, json={}).status_code == 405

        # A customer can manage their own previously confirmed appointment.
        # Once cancelled, the limited staff continuity lookup must stop
        # projecting it, even while the same post-grace term remains current.
        settled = snapshot(engine, payment)
        cancelled = app_client.patch(
            f"/api/v1/schedule/bookings/{original['id']}", headers=customer,
            json={"action": "cancel", "expected_version": original["version"]},
        )
        assert cancelled.status_code == 200, cancelled.text
        cancellation = cancelled.json()
        assert (cancellation["id"], cancellation["status"]) == (original["id"], "cancelled")
        closed = http.get(path, headers=owner)
        assert closed.status_code == 404
        assert closed.headers["cache-control"] == PRIVATE["Cache-Control"]
        assert closed.json() == {"code": "RESOURCE_NOT_FOUND"}
        assert snapshot(engine, payment) == settled

        renewed = seed(engine, tenant, expected=term_end, next_term=term_end + timedelta(days=30))
        assert repository.settle(renewed) is SettlementDecision.ACCEPT
        payment = renewed
        assert http.get(path, headers=owner).status_code == 404  # normal paid path restored
        assert app_client.get("/api/v1/schedule/bookings", headers=customer).json() == [cancellation]


    with monkeypatch.context() as scope:
        scope.delenv("SMARTQUEUE_ENV")
        with pytest.raises(ValueError, match="disposable loopback test database"):
            harness(app_client, lambda: now, term_for)
        scope.setenv("SMARTQUEUE_ENV", "production")
        with pytest.raises(ValueError, match="disposable loopback test database"):
            harness(app_client, lambda: now, term_for)


def test_post_grace_lookup_distinguishes_persisted_booking_cutoff(
    request: pytest.FixtureRequest,
) -> None:
    require_disposable_databases()

    app_client = request.getfixturevalue("schedule_client")
    engine, repository = request.getfixturevalue("ledger")
    owner, ids = setup(app_client)
    tenant = UUID(owner["X-Tenant-ID"])
    first_customer, next_customer = login(app_client), login(app_client)
    start = (datetime.now(UTC) + timedelta(days=5)).replace(second=0, microsecond=0)
    earlier = book(app_client, first_customer, slot(app_client, owner, ids, start))
    boundary = book(app_client, next_customer, slot(app_client, owner, ids, start + timedelta(hours=1)))
    assert earlier["status"] == boundary["status"] == "confirmed"
    early_id, edge_id = (UUID(receipt["id"]) for receipt in (earlier, boundary))
    with app_client.app.state.engine.connect() as db:
        created = dict(db.execute(select(ScheduleBooking.id, ScheduleBooking.created_at).where(
            ScheduleBooking.tenant_id == tenant, ScheduleBooking.id.in_([early_id, edge_id]),
        )).tuples().all())
    cutoff = created[edge_id].astimezone(UTC)
    assert created[early_id].astimezone(UTC) < cutoff
    term_end = cutoff - GRACE_PERIOD
    with engine.begin() as db:
        db.execute(entitlements.insert().values(tenant_id=tenant))
    payment = seed(engine, tenant, expected=None, next_term=term_end)
    assert repository.settle(payment) is SettlementDecision.ACCEPT
    paid, captures, audits = snapshot(engine, payment)
    assert (paid, captures, audits) == (term_end, 1, [(None, term_end)])
    term = ContinuityTerm(tenant, True, False, True, paid.astimezone(UTC))
    now = cutoff

    with TestClient(harness(app_client, lambda: now, lambda tenant_id: term if tenant_id == tenant else None)) as http:
        for instant in (cutoff, cutoff + timedelta(days=1)):
            now = instant
            eligible = http.get(f"{PATH}/{early_id}", headers=owner)
            not_eligible = http.get(f"{PATH}/{edge_id}", headers=owner)
            assert eligible.status_code == 200 and eligible.json() == {"status": "confirmed"}
            assert not_eligible.status_code == 404 and not_eligible.json() == {"code": "RESOURCE_NOT_FOUND"}
            assert eligible.headers["cache-control"] == not_eligible.headers["cache-control"] == PRIVATE["Cache-Control"]

    assert app_client.get("/api/v1/schedule/bookings", headers=first_customer).json() == [earlier]
    assert app_client.get("/api/v1/schedule/bookings", headers=next_customer).json() == [boundary]
    assert snapshot(engine, payment) == (term_end, 1, [(None, term_end)])


def test_post_grace_reception_continuity_ends_with_staff_session(
    request: pytest.FixtureRequest,
) -> None:
    require_disposable_databases()

    app_client = request.getfixturevalue("schedule_client")
    engine, repository = request.getfixturevalue("ledger")
    owner, ids = setup(app_client)
    receptionist = _member(app_client, owner, "receptionist")
    customer = login(app_client)
    tenant = UUID(owner["X-Tenant-ID"])
    start = (datetime.now(UTC) + timedelta(days=5)).replace(second=0, microsecond=0)
    cutoff = start + timedelta(minutes=15)
    term_end = cutoff - GRACE_PERIOD
    original = book(app_client, customer, slot(app_client, owner, ids, start))
    assert original["status"] == "confirmed"

    with engine.begin() as db:
        db.execute(entitlements.insert().values(tenant_id=tenant))
    payment = seed(engine, tenant, expected=None, next_term=term_end)
    assert repository.settle(payment) is SettlementDecision.ACCEPT
    paid, captures, audits = snapshot(engine, payment)
    assert (paid, captures, audits) == (term_end, 1, [(None, term_end)])
    term = ContinuityTerm(tenant, True, False, True, term_end)

    path = f"{PATH}/{original['id']}"
    now = cutoff - timedelta(microseconds=1)
    with TestClient(harness(app_client, lambda: now, lambda value: term if value == tenant else None)) as http:
        assert http.get(path, headers=receptionist).status_code == 404  # Only the normal paid path.
        now = cutoff
        accessible = http.get(path, headers=receptionist)
        assert (accessible.status_code, accessible.json()) == (200, {"status": "confirmed"})
        assert accessible.headers["cache-control"] == PRIVATE["Cache-Control"]

        assert app_client.post("/api/v1/auth/logout", headers=receptionist).status_code == 200
        signed_out = http.get(path, headers=receptionist)
        assert (signed_out.status_code, signed_out.json()) == (401, {"code": "INVALID_SESSION"})
        assert signed_out.headers["cache-control"] == PRIVATE["Cache-Control"]
        owner_read = http.get(path, headers=owner)
        assert (owner_read.status_code, owner_read.json()) == (200, {"status": "confirmed"})

    assert app_client.get("/api/v1/schedule/bookings", headers=customer).json() == [original]
    assert snapshot(engine, payment) == (term_end, 1, [(None, term_end)])
