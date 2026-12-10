from dataclasses import replace
from uuid import UUID

import pytest

from app.subscription_reconciliation import (
    MonthlyInvoice,
    SettlementDecision,
    VerifiedSettlement,
    reconcile_monthly_invoice,
)

INVOICE = MonthlyInvoice(UUID(int=10), UUID(int=20), "synthetic-provider", "account-test", "order-test")
PAID = VerifiedSettlement(
    INVOICE.tenant_id,
    INVOICE.invoice_id,
    INVOICE.provider,
    INVOICE.merchant_account,
    INVOICE.order_reference,
    "capture-test",
    99_900,
    "INR",
    True,
)


def test_exact_capture_is_eligible_for_recording_but_never_rewards_twice() -> None:
    assert reconcile_monthly_invoice(INVOICE, PAID) is SettlementDecision.ACCEPT
    saved = replace(INVOICE, recorded_capture_reference=PAID.capture_reference)
    assert reconcile_monthly_invoice(saved, PAID) is SettlementDecision.ALREADY_RECORDED


def test_second_distinct_capture_requires_billing_review() -> None:
    saved = replace(INVOICE, recorded_capture_reference="prior-capture")
    assert reconcile_monthly_invoice(saved, PAID) is SettlementDecision.PAYMENT_CONFLICT


@pytest.mark.parametrize("changed", [
    replace(PAID, tenant_id=UUID(int=11)),
    replace(PAID, invoice_id=UUID(int=21)),
    replace(PAID, provider="other"),
    replace(PAID, merchant_account="different-account"),
    replace(PAID, order_reference="other-order"),
    replace(PAID, currency="USD"),
    replace(PAID, currency="inr"),
    replace(PAID, amount_minor=99_899),
    replace(PAID, amount_minor=99_901),
    replace(PAID, capture_reference=""),
    replace(PAID, capture_reference="with spaces"),
    replace(PAID, capture_reference="x" * 129),
])
def test_incomplete_or_unmatched_settlement_never_qualifies(changed: VerifiedSettlement) -> None:
    assert reconcile_monthly_invoice(INVOICE, changed) is SettlementDecision.MISMATCH
    settled = replace(INVOICE, recorded_capture_reference=PAID.capture_reference)
    assert reconcile_monthly_invoice(settled, changed) is SettlementDecision.MISMATCH


def test_unverified_capture_status_and_corrupt_terms_cannot_grant_plan() -> None:
    assert reconcile_monthly_invoice(INVOICE, replace(PAID, captured=False)) is SettlementDecision.NOT_CAPTURED
    cheap = replace(INVOICE, amount_minor=1)
    assert reconcile_monthly_invoice(cheap, replace(PAID, amount_minor=1)) is SettlementDecision.MISMATCH
    different_currency = replace(INVOICE, currency="USD")
    assert reconcile_monthly_invoice(different_currency, replace(PAID, currency="USD")) is SettlementDecision.MISMATCH
