"""Test-only billing intentions use the existing standalone ledger database."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import func, select

from app.subscription_reconciliation import SettlementDecision, VerifiedSettlement
from app.subscription_settlement_ledger import AuthorizedInvoiceTerms, InvoiceIssueDecision, entitlements, invoices
from test_subscription_settlement_ledger import END, START, ledger as ledger_fixture, snapshot

ledger = ledger_fixture


def terms_for(engine, expected=START, next_term=END):
    tenant = uuid4()
    with engine.begin() as db:
        db.execute(entitlements.insert().values(tenant_id=tenant, paid_through=expected))
    return AuthorizedInvoiceTerms(tenant, uuid4(), "synthetic", "test-merchant", uuid4().hex, expected, next_term)


def test_invoice_issuance_then_settlement_preserves_exact_retries(ledger):
    engine, repository = ledger
    terms = terms_for(engine, expected=None)
    assert repository.issue_invoice(terms) is InvoiceIssueDecision.ISSUED
    assert repository.issue_invoice(terms) is InvoiceIssueDecision.ALREADY_ISSUED
    assert repository.issue_invoice(replace(terms, next_paid_through=END + timedelta(days=1))) is InvoiceIssueDecision.CONFLICT
    payment = VerifiedSettlement(terms.tenant_id, terms.invoice_id, terms.provider, terms.merchant_account,
                                 terms.order_reference, uuid4().hex, 99_900, "INR", True)
    assert snapshot(engine, payment) == (None, 0, [])
    assert repository.settle(payment) is SettlementDecision.ACCEPT
    assert repository.settle(payment) is SettlementDecision.ALREADY_RECORDED
    assert repository.issue_invoice(terms) is InvoiceIssueDecision.ALREADY_ISSUED
    assert snapshot(engine, payment) == (END, 1, [(None, END)])


def test_concurrent_different_orders_can_only_issue_one_invoice_for_the_same_term(ledger):
    engine, repository = ledger
    first = terms_for(engine)
    competing = replace(first, invoice_id=uuid4(), order_reference=uuid4().hex)
    with ThreadPoolExecutor(max_workers=4) as pool:
        outcomes = list(pool.map(repository.issue_invoice, [first, first, competing, competing]))
    assert outcomes.count(InvoiceIssueDecision.ISSUED) == 1
    assert outcomes.count(InvoiceIssueDecision.ALREADY_ISSUED) == 1
    assert outcomes.count(InvoiceIssueDecision.CONFLICT) == 2
    with engine.connect() as db:
        assert db.scalar(select(func.count()).select_from(invoices).where(invoices.c.tenant_id == first.tenant_id)) == 1


def test_conflicting_order_and_unapproved_or_invalid_terms_do_not_write(ledger):
    engine, repository = ledger
    first, second = terms_for(engine), terms_for(engine)
    assert repository.issue_invoice(first) is InvoiceIssueDecision.ISSUED
    assert repository.issue_invoice(replace(second, order_reference=first.order_reference)) is InvoiceIssueDecision.CONFLICT
    assert repository.issue_invoice(replace(second, invoice_id=first.invoice_id)) is InvoiceIssueDecision.CONFLICT
    assert repository.issue_invoice(replace(second, expected_paid_through=None)) is InvoiceIssueDecision.CONFLICT
    assert repository.issue_invoice(replace(second, next_paid_through=START)) is InvoiceIssueDecision.INVALID
    assert repository.issue_invoice(replace(second, order_reference="has spaces")) is InvoiceIssueDecision.INVALID
    assert repository.issue_invoice(replace(second, next_paid_through=END.astimezone(ZoneInfo("Asia/Kolkata")))) is (
        InvoiceIssueDecision.INVALID
    )
    assert repository.issue_invoice(second) is InvoiceIssueDecision.ISSUED
