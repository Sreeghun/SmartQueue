"""Synthetic PostgreSQL acceptance: billing policy and booking persistence, not live gating."""

import os
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.models import Membership, ScheduleBooking, Tenant
from app.subscription_appointment_continuity import (
    ContinuityAppointment,
    ContinuityStaff,
    ContinuityTerm,
    allows_continuity_lookup,
)
from app.subscription_entitlement import CURRENCY, GRACE_PERIOD, MONTHLY_PRICE_MINOR, StaffEntitlement, staff_entitlement
from app.subscription_reconciliation import SettlementDecision, VerifiedSettlement
from app.subscription_settlement_ledger import DATABASE, AuthorizedInvoiceTerms, InvoiceIssueDecision, entitlements
from test_customer_reschedule import book, slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup
from test_subscription_settlement_ledger import ledger as ledger_fixture, snapshot

ledger = ledger_fixture
schedule_client = schedule_fixture


def test_confirmed_booking_spans_expiry_and_survives_verified_renewal(request: pytest.FixtureRequest) -> None:
    for name, database in (("TEST_DATABASE_URL", "smartqueue_test"), ("TEST_PLATFORM_LEDGER_URL", DATABASE)):
        value = os.environ.get(name)
        if not value:
            pytest.skip("Requires isolated loopback PostgreSQL tenant and platform test databases")
        url = make_url(value)
        assert (url.drivername, url.database) == ("postgresql+psycopg", database)
        assert url.host in {"127.0.0.1", "::1"} and not url.query

    c = request.getfixturevalue("schedule_client")
    engine, repository = request.getfixturevalue("ledger")
    owner_a, ids_a = setup(c)
    owner_b, ids_b = setup(c)
    tenant_a = UUID(owner_a["X-Tenant-ID"])
    tenant_b = UUID(owner_b["X-Tenant-ID"])
    customer_a, customer_b = login(c), login(c)

    start = (datetime.now(UTC) + timedelta(days=5)).replace(second=0, microsecond=0)
    cutoff = start + timedelta(minutes=15)
    end_a = cutoff - GRACE_PERIOD
    end_b = cutoff + timedelta(days=20)
    renewed_end = end_a + timedelta(days=30)
    with engine.begin() as db:
        db.execute(entitlements.insert(), [{"tenant_id": tenant_a}, {"tenant_id": tenant_b}])

    def payment(tenant: UUID, previous: datetime | None, through: datetime) -> VerifiedSettlement:
        terms = AuthorizedInvoiceTerms(tenant, uuid4(), "local", "synthetic", uuid4().hex, previous, through)
        assert repository.issue_invoice(terms) is InvoiceIssueDecision.ISSUED
        return VerifiedSettlement(tenant, terms.invoice_id, terms.provider, terms.merchant_account,
                                  terms.order_reference, uuid4().hex, MONTHLY_PRICE_MINOR, CURRENCY, True)

    first_a, first_b = payment(tenant_a, None, end_a), payment(tenant_b, None, end_b)
    def policy(settlement: VerifiedSettlement, when: datetime, role: str = "owner") -> StaffEntitlement:
        paid, captured, audits = snapshot(engine, settlement)
        verified = bool(paid is not None and captured == 1 and len(audits) == 1 and audits[0][1] == paid)
        return staff_entitlement(role=role, tenant_active=True, membership_active=True,
                                 paid_through=paid.astimezone(UTC) if paid else None,
                                 payment_verified=verified, now=when)

    # An active business with an issued but unpaid invoice gets no grace.
    unpaid = policy(first_a, cutoff - timedelta(seconds=1))
    assert unpaid is StaffEntitlement.UNVERIFIED and not unpaid.allows_staff_access
    assert repository.settle(first_a) is SettlementDecision.ACCEPT
    assert repository.settle(first_b) is SettlementDecision.ACCEPT
    receipt_b = snapshot(engine, first_b)
    assert receipt_b == (end_b, 1, [(None, end_b)])
    assert policy(first_a, datetime.now(UTC)) is StaffEntitlement.ACTIVE
    original_a = book(c, customer_a, slot(c, owner_a, ids_a, start))
    assert original_a["status"] == "confirmed"
    assert datetime.fromisoformat(original_a["slot"]["starts_at"]) < cutoff
    assert cutoff < datetime.fromisoformat(original_a["slot"]["ends_at"])

    def assert_history(actor, booking):
        resp = c.get("/api/v1/schedule/bookings", headers=actor)
        assert resp.status_code == 200
        assert resp.json() == [booking]

    just_before = policy(first_a, cutoff - timedelta(seconds=1))
    exact_cutoff = policy(first_a, cutoff)
    assert just_before is StaffEntitlement.GRACE and just_before.allows_staff_access
    assert exact_cutoff is StaffEntitlement.LOCKED and not exact_cutoff.allows_staff_access
    assert policy(first_a, cutoff, "customer") is StaffEntitlement.UNAUTHORIZED
    assert policy(first_b, cutoff) is StaffEntitlement.ACTIVE

    # Use the real persisted immutable booking timestamp and current tenant/
    # membership state to evaluate the unused, exact-appointment policy.
    booking_id = UUID(original_a["id"])
    with Session(c.app.state.engine) as db:
        booking = db.get(ScheduleBooking, booking_id)
        tenant = db.get(Tenant, tenant_a)
        owner = db.scalars(select(Membership).where(Membership.tenant_id == tenant_a)).one()
        other_owner = db.scalars(select(Membership).where(Membership.tenant_id == tenant_b)).one()
        assert booking is not None and tenant is not None
        assert booking.created_at.astimezone(UTC) < cutoff
        receipt = ContinuityAppointment(booking.id, booking.tenant_id, booking.created_at.astimezone(UTC),
                                        booking.status, original_a["slot"]["allocation"])
        staff = ContinuityStaff(owner.user_id, owner.tenant_id, owner.role, owner.status == "active", True)
        foreign_staff = ContinuityStaff(other_owner.user_id, other_owner.tenant_id, other_owner.role,
                                        other_owner.status == "active", True)
        tenant_active, platform_suspended = tenant.status == "active", tenant.status == "suspended"

    def continuity(settlement: VerifiedSettlement, when: datetime, staff: ContinuityStaff,
                   target_id: UUID = booking_id) -> bool:
        paid, captured, audits = snapshot(engine, settlement)
        verified = bool(paid is not None and captured == 1 and len(audits) == 1 and audits[0][1] == paid)
        term = ContinuityTerm(settlement.tenant_id, tenant_active, platform_suspended, verified,
                              paid.astimezone(UTC) if paid else None)
        return allows_continuity_lookup(session_account_id=staff.account_id, tenant_id=tenant_a,
                                        appointment_id=target_id, staff=staff, term=term,
                                        appointment=receipt, now=when)

    assert not continuity(first_a, cutoff - timedelta(seconds=1), staff)
    assert continuity(first_a, cutoff, staff)
    assert not continuity(first_a, cutoff, foreign_staff)
    assert not continuity(first_a, cutoff, staff, uuid4())

    # Runtime remains ungated. This real API operation is separate from the
    # policy clock above; do not infer a production reception path from it.
    original_b = book(c, customer_b, slot(c, owner_b, ids_b, start))
    assert original_b["status"] == "confirmed"
    assert_history(customer_a, original_a)
    assert_history(customer_b, original_b)

    renewed = payment(tenant_a, end_a, renewed_end)
    assert repository.settle(renewed) is SettlementDecision.ACCEPT
    assert repository.settle(renewed) is SettlementDecision.ALREADY_RECORDED
    assert snapshot(engine, renewed) == (renewed_end, 1, [(end_a, renewed_end)])
    assert policy(renewed, cutoff) is StaffEntitlement.ACTIVE
    assert not continuity(renewed, cutoff, staff)
    assert snapshot(engine, first_b) == receipt_b
    assert policy(first_b, cutoff) is StaffEntitlement.ACTIVE
    assert_history(customer_a, original_a)
    assert_history(customer_b, original_b)
