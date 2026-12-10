"""Decide whether an authenticated provider settlement exactly matches an invoice.

This is not webhook verification, durable deduplication, or an entitlement write.
Only a server-side provider adapter may construct a VerifiedSettlement after
authenticating the event and verifying transaction details with the provider
when required. Nothing from this module is exposed as an HTTP response.
"""

from dataclasses import dataclass
from enum import StrEnum
from uuid import UUID

from .subscription_entitlement import CURRENCY, MONTHLY_PRICE_MINOR


class SettlementDecision(StrEnum):
    ACCEPT = "accept"
    ALREADY_RECORDED = "already_recorded"
    MISMATCH = "mismatch"
    PAYMENT_CONFLICT = "payment_conflict"
    NOT_CAPTURED = "not_captured"


@dataclass(frozen=True)
class MonthlyInvoice:
    tenant_id: UUID
    invoice_id: UUID
    provider: str
    merchant_account: str
    order_reference: str
    amount_minor: int = MONTHLY_PRICE_MINOR
    currency: str = CURRENCY
    recorded_capture_reference: str | None = None


@dataclass(frozen=True)
class VerifiedSettlement:
    tenant_id: UUID
    invoice_id: UUID
    provider: str
    merchant_account: str
    order_reference: str
    capture_reference: str
    amount_minor: int
    currency: str
    captured: bool


def _reference(value: str) -> bool:
    return 0 < len(value) <= 128 and value.isascii() and value.isprintable() and not any(
        char.isspace() for char in value
    )


def reconcile_monthly_invoice(invoice: MonthlyInvoice, verified: VerifiedSettlement) -> SettlementDecision:
    """Validate fixed plan terms and the provider, tenant, invoice and order binding.

    The eventual ledger transaction must lock the invoice, enforce provider
    account and capture uniqueness, store the event/audit, and extend paid-through
    atomically. An exact already-recorded capture never awards another period.
    """
    if (
        not all(_reference(value) for value in (
            invoice.provider, invoice.merchant_account, invoice.order_reference, verified.capture_reference,
        ))
        or (invoice.recorded_capture_reference is not None and not _reference(invoice.recorded_capture_reference))
        or type(invoice.amount_minor) is not int
        or type(verified.amount_minor) is not int
        or invoice.amount_minor != MONTHLY_PRICE_MINOR
        or verified.amount_minor != invoice.amount_minor
        or invoice.currency != CURRENCY
        or verified.currency != invoice.currency
        or verified.tenant_id != invoice.tenant_id
        or verified.invoice_id != invoice.invoice_id
        or verified.provider != invoice.provider
        or verified.merchant_account != invoice.merchant_account
        or verified.order_reference != invoice.order_reference
    ):
        return SettlementDecision.MISMATCH
    if verified.captured is not True:
        return SettlementDecision.NOT_CAPTURED
    if invoice.recorded_capture_reference is None:
        return SettlementDecision.ACCEPT
    if verified.capture_reference == invoice.recorded_capture_reference:
        return SettlementDecision.ALREADY_RECORDED
    return SettlementDecision.PAYMENT_CONFLICT
