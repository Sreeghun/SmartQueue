from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, replace
from datetime import UTC, timedelta
from threading import Event
from uuid import uuid4

import pytest
from sqlalchemy import event, update

from app.subscription_billing_policy import VerifiedBillingMembership
from app.subscription_receipt_read import DisposableSubscriptionReceiptReader, InconsistentSubscriptionReceipt
from app.subscription_reconciliation import SettlementDecision
from app.subscription_settlement_ledger import audit, captures
from test_subscription_settlement_ledger import END, ledger as ledger_fixture, seed

ledger = ledger_fixture
FLAG = "SMARTQUEUE_ENABLE_SUBSCRIPTION_RECEIPT_READ_TEST"


def member(tenant):
    return VerifiedBillingMembership(uuid4(), tenant, "owner", True, True, True, True)


def read(reader, owner, payment):
    return reader.read(session_account_id=owner.account_id, target_tenant_id=owner.tenant_id,
                       invoice_id=payment.invoice_id, membership=owner)


def test_requires_separate_explicit_local_opt_in(ledger, monkeypatch):
    engine, _ = ledger
    monkeypatch.delenv(FLAG, raising=False)
    with pytest.raises(ValueError):
        DisposableSubscriptionReceiptReader(engine)
    monkeypatch.setenv(FLAG, "true")
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    with pytest.raises(ValueError):
        DisposableSubscriptionReceiptReader(engine)


def test_pending_and_settled_receipt_are_distinct_and_history_stays_exact(ledger, monkeypatch):
    engine, repository = ledger
    monkeypatch.setenv(FLAG, "true")
    payment = seed(engine, expected=None)
    owner = member(payment.tenant_id)
    reader = DisposableSubscriptionReceiptReader(engine)
    pending = read(reader, owner, payment)
    assert pending is not None and not pending.settled
    assert asdict(pending) == {
        "invoice_id": payment.invoice_id, "amount_minor": 99_900, "currency": "INR",
        "paid_through": None, "settled_at": None,
    }
    assert repository.settle(payment) is SettlementDecision.ACCEPT
    paid = read(reader, owner, payment)
    assert paid is not None and paid.settled and paid.paid_through == END
    assert paid.settled_at is not None and paid.settled_at.tzinfo is UTC
    later = seed(engine, owner.tenant_id, expected=END, next_term=END + timedelta(days=30))
    assert repository.settle(later) is SettlementDecision.ACCEPT
    assert read(reader, owner, payment) == paid
    newest = read(reader, owner, later)
    assert newest is not None and newest.paid_through == END + timedelta(days=30)


def test_wrong_role_never_connects_and_other_tenant_receipt_is_absent(ledger, monkeypatch):
    engine, _ = ledger
    monkeypatch.setenv(FLAG, "true")
    payment, other = seed(engine), seed(engine)
    reader = DisposableSubscriptionReceiptReader(engine)
    owner = member(payment.tenant_id)
    assert read(reader, owner, other) is None
    assert read(reader, owner, replace(payment, invoice_id=uuid4())) is None

    def no_connection(*args):
        raise AssertionError("unauthorized statements must not claim a database connection")

    event.listen(engine, "checkout", no_connection)
    try:
        assert read(reader, replace(owner, role="receptionist"), payment) is None
        assert read(reader, replace(owner, billing_step_up_verified=False), payment) is None
        assert reader.read(session_account_id=uuid4(), target_tenant_id=owner.tenant_id,
                           invoice_id=payment.invoice_id, membership=owner) is None
    finally:
        event.remove(engine, "checkout", no_connection)


@pytest.mark.parametrize("issue", ["missing_audit", "wrong_term", "wrong_merchant"])
def test_partial_ledger_is_not_reported_as_unpaid_or_settled(ledger, monkeypatch, issue):
    engine, repository = ledger
    monkeypatch.setenv(FLAG, "true")
    payment = seed(engine)
    reader = DisposableSubscriptionReceiptReader(engine)
    assert repository.settle(payment) is SettlementDecision.ACCEPT
    with engine.begin() as db:
        if issue == "missing_audit":
            db.execute(audit.delete().where(audit.c.invoice_id == payment.invoice_id))
        elif issue == "wrong_term":
            db.execute(update(audit).where(audit.c.invoice_id == payment.invoice_id)
                       .values(paid_through=END + timedelta(days=1)))
        else:
            db.execute(update(captures).where(captures.c.invoice_id == payment.invoice_id).values(merchant_account="other"))
    with pytest.raises(InconsistentSubscriptionReceipt):
        read(reader, member(payment.tenant_id), payment)


def test_renewal_receipt_only_switches_from_pending_after_commit(ledger, monkeypatch):
    engine, repository = ledger
    monkeypatch.setenv(FLAG, "true")
    original = seed(engine, expected=None)
    assert repository.settle(original) is SettlementDecision.ACCEPT
    owner = member(original.tenant_id)
    reader = DisposableSubscriptionReceiptReader(engine)
    issued_receipt = read(reader, owner, original)
    assert issued_receipt is not None and issued_receipt.settled

    next_term = END + timedelta(days=30)
    renewal = seed(engine, owner.tenant_id, expected=END, next_term=next_term)
    pending = read(reader, owner, renewal)
    assert pending is not None and not pending.settled
    audit_written, allow_commit = Event(), Event()

    def hold_renewal_write(_connection, _cursor, statement, *_):
        if statement.startswith("INSERT INTO platform_settlement_audit "):
            audit_written.set()
            assert allow_commit.wait(timeout=5), "Synthetic renewal was not released"

    event.listen(engine, "after_cursor_execute", hold_renewal_write)
    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            settled = pool.submit(repository.settle, renewal)
            try:
                assert audit_written.wait(timeout=5), "Renewal never wrote its uncommitted audit row"
                assert read(reader, owner, renewal) == pending
                assert read(reader, owner, original) == issued_receipt
            finally:
                allow_commit.set()
            assert settled.result(timeout=5) is SettlementDecision.ACCEPT
    finally:
        event.remove(engine, "after_cursor_execute", hold_renewal_write)

    new_receipt = read(reader, owner, renewal)
    assert new_receipt is not None and new_receipt.settled and new_receipt.paid_through == next_term
    assert read(reader, owner, original) == issued_receipt
    assert repository.settle(renewal) is SettlementDecision.ALREADY_RECORDED
    assert read(reader, owner, renewal) == new_receipt
