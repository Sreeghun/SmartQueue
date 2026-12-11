"""Opt-in transaction acceptance on a separate synthetic platform database."""

import os
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, event, func, select

from app.subscription_reconciliation import SettlementDecision, VerifiedSettlement
from app.subscription_settlement_ledger import DisposableSettlementLedger, audit, captures, entitlements, invoices, metadata

START = datetime(2031, 4, 1, tzinfo=UTC)
END = START + timedelta(days=30)


@pytest.fixture
def ledger(monkeypatch):
    url = os.environ.get("TEST_PLATFORM_LEDGER_URL")
    if not url:
        pytest.skip("Requires isolated loopback PostgreSQL platform ledger database")
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("SMARTQUEUE_ENABLE_SETTLEMENT_LEDGER_TEST", "true")
    engine = create_engine(url)
    try:
        repository = DisposableSettlementLedger(engine)
        metadata.create_all(engine)
        yield engine, repository
    finally:
        engine.dispose()


def seed(engine, tenant=None, *, expected=START, next_term=END, reference=None):
    invoice_id = uuid4()
    with engine.begin() as db:
        if tenant is None:
            tenant = uuid4()
            db.execute(entitlements.insert().values(tenant_id=tenant, paid_through=expected))
        order = uuid4().hex
        db.execute(invoices.insert().values(
            tenant_id=tenant, invoice_id=invoice_id, provider="local", merchant_account="synthetic",
            order_reference=order, amount_minor=99_900, currency="INR",
            expected_paid_through=expected, next_paid_through=next_term,
        ))
    return VerifiedSettlement(tenant, invoice_id, "local", "synthetic", order,
                              reference or uuid4().hex, 99_900, "INR", True)


def snapshot(engine, payment):
    with engine.connect() as db:
        paid_through = db.scalar(select(entitlements.c.paid_through).where(
            entitlements.c.tenant_id == payment.tenant_id,
        ))
        captured = db.scalar(select(func.count()).select_from(captures).where(
            captures.c.invoice_id == payment.invoice_id,
        ))
        events = db.execute(select(audit.c.previous_paid_through, audit.c.paid_through).where(
            audit.c.invoice_id == payment.invoice_id,
        )).all()
    return paid_through, captured, events


def test_exact_retries_concurrently_settle_once_and_survive_new_repository(ledger):
    engine, repository = ledger
    payment = seed(engine)
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(repository.settle, [payment] * 4))
    assert results.count(SettlementDecision.ACCEPT) == 1
    assert results.count(SettlementDecision.ALREADY_RECORDED) == 3
    assert DisposableSettlementLedger(engine).settle(payment) is SettlementDecision.ALREADY_RECORDED
    assert repository.settle(replace(payment, capture_reference=uuid4().hex)) is SettlementDecision.PAYMENT_CONFLICT
    assert repository.settle(replace(payment, amount_minor=1)) is SettlementDecision.MISMATCH
    assert snapshot(engine, payment) == (END, 1, [(START, END)])


def test_duplicate_provider_capture_cannot_pay_another_invoice_or_business(ledger):
    engine, repository = ledger
    first = seed(engine)
    second = seed(engine, reference=first.capture_reference)
    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(repository.settle, (first, second)))
    assert set(outcomes) == {SettlementDecision.ACCEPT, SettlementDecision.PAYMENT_CONFLICT}
    for payment, outcome in zip((first, second), outcomes, strict=True):
        if outcome is SettlementDecision.ACCEPT:
            assert snapshot(engine, payment) == (END, 1, [(START, END)])
        else:
            assert snapshot(engine, payment) == (START, 0, [])


def test_losing_stale_term_does_not_consume_capture_and_next_current_term_works(ledger):
    engine, repository = ledger
    first = seed(engine)
    stale = seed(engine, first.tenant_id)
    later = seed(engine, first.tenant_id, expected=END, next_term=END + timedelta(days=31),
                 reference=stale.capture_reference)
    assert repository.settle(first) is SettlementDecision.ACCEPT
    assert repository.settle(stale) is SettlementDecision.PAYMENT_CONFLICT
    assert snapshot(engine, stale) == (END, 0, [])
    assert repository.settle(later) is SettlementDecision.ACCEPT
    assert snapshot(engine, later) == (END + timedelta(days=31), 1, [(END, END + timedelta(days=31))])


def test_audit_failure_rolls_back_capture_and_entitlement(ledger):
    engine, repository = ledger
    payment = seed(engine, expected=None)

    def fail_only_audit(_, __, statement, *args):
        if statement.startswith("INSERT INTO platform_settlement_audit "):
            raise RuntimeError("Synthetic audit unavailable")

    event.listen(engine, "before_cursor_execute", fail_only_audit)
    try:
        with pytest.raises(RuntimeError, match="Synthetic audit unavailable"):
            repository.settle(payment)
    finally:
        event.remove(engine, "before_cursor_execute", fail_only_audit)
    assert snapshot(engine, payment) == (None, 0, [])
    assert repository.settle(payment) is SettlementDecision.ACCEPT
    assert snapshot(engine, payment) == (END, 1, [(None, END)])


def test_guard_rejects_primary_tenant_database_and_production(ledger, monkeypatch):
    engine, _ = ledger
    for modified in (engine.url.set(database="smartqueue_test"), engine.url.set(host="remote.invalid")):
        other = create_engine(modified)
        try:
            with pytest.raises(ValueError, match="separate loopback"):
                DisposableSettlementLedger(other)
        finally:
            other.dispose()
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    with pytest.raises(ValueError, match="separate loopback"):
        DisposableSettlementLedger(engine)
