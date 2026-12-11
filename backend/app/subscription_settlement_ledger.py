"""Disposable platform PostgreSQL ledger; never initialized by the application.

The caller gives this prototype a separate synthetic database and an already
verified provider settlement. No provider messages, routes, tenant migrations,
plan calendar rules, or entitlement enforcement are wired here.
"""

import os
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from uuid import UUID

from sqlalchemy import (
    BigInteger, CheckConstraint, Column, DateTime, ForeignKey, MetaData, String, Table,
    UniqueConstraint, Uuid, func, select, update,
)
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Engine

from .subscription_entitlement import CURRENCY, MONTHLY_PRICE_MINOR
from .subscription_reconciliation import (
    MonthlyInvoice,
    SettlementDecision,
    VerifiedSettlement,
    reconcile_monthly_invoice,
)

DATABASE = "winterfell_platform_ledger_test"
metadata = MetaData()
entitlements = Table(
    "platform_entitlements", metadata,
    Column("tenant_id", Uuid, primary_key=True),
    Column("paid_through", DateTime(timezone=True)),
)
invoices = Table(
    "platform_monthly_invoices", metadata,
    Column("invoice_id", Uuid, primary_key=True),
    Column("tenant_id", Uuid, ForeignKey(entitlements.c.tenant_id), nullable=False),
    Column("provider", String(128), nullable=False),
    Column("merchant_account", String(128), nullable=False),
    Column("order_reference", String(128), nullable=False),
    Column("amount_minor", BigInteger, nullable=False),
    Column("currency", String(3), nullable=False),
    Column("expected_paid_through", DateTime(timezone=True)),
    Column("next_paid_through", DateTime(timezone=True), nullable=False),
    UniqueConstraint("provider", "merchant_account", "order_reference"),
    CheckConstraint("expected_paid_through IS NULL OR next_paid_through > expected_paid_through"),
)
captures = Table(
    "platform_settlement_captures", metadata,
    Column("invoice_id", Uuid, ForeignKey(invoices.c.invoice_id), primary_key=True),
    Column("provider", String(128), nullable=False),
    Column("merchant_account", String(128), nullable=False),
    Column("capture_reference", String(128), nullable=False),
    UniqueConstraint("provider", "merchant_account", "capture_reference"),
)
audit = Table(
    "platform_settlement_audit", metadata,
    Column("invoice_id", Uuid, ForeignKey(captures.c.invoice_id), primary_key=True),
    Column("previous_paid_through", DateTime(timezone=True)),
    Column("paid_through", DateTime(timezone=True), nullable=False),
    Column("recorded_at", DateTime(timezone=True), server_default=func.now(), nullable=False),
)


class InvoiceIssueDecision(StrEnum):
    ISSUED = "issued"
    ALREADY_ISSUED = "already_issued"
    CONFLICT = "conflict"
    INVALID = "invalid"


@dataclass(frozen=True)
class AuthorizedInvoiceTerms:
    """Trusted local server intent, never populated directly from client data."""

    tenant_id: UUID
    invoice_id: UUID
    provider: str
    merchant_account: str
    order_reference: str
    expected_paid_through: datetime | None
    next_paid_through: datetime


def _order_reference(value: str) -> bool:
    return 0 < len(value) <= 128 and value.isascii() and value.isprintable() and not any(
        char.isspace() for char in value
    )


class DisposableSettlementLedger:
    def __init__(self, engine: Engine):
        url = engine.url
        if (os.environ.get("SMARTQUEUE_ENV") != "test"
                or os.environ.get("SMARTQUEUE_ENABLE_SETTLEMENT_LEDGER_TEST") != "true"
                or url.drivername != "postgresql+psycopg" or url.database != DATABASE
                or url.host not in {"127.0.0.1", "::1"} or url.query):
            raise ValueError("Settlement rehearsal requires explicit opt-in and its separate loopback test database")
        # No DDL or side effects on initialization.
        self._engine = engine

    def issue_invoice(self, terms: AuthorizedInvoiceTerms) -> InvoiceIssueDecision:
        """Persist one prospective invoice per expected term; never alter an existing invoice."""
        expected, upcoming = terms.expected_paid_through, terms.next_paid_through
        if (not all(_order_reference(part) for part in (terms.provider, terms.merchant_account, terms.order_reference))
                or upcoming.utcoffset() != timedelta(0)
                or (expected is not None and (expected.utcoffset() != timedelta(0) or upcoming <= expected))):
            return InvoiceIssueDecision.INVALID
        fields = {
            "tenant_id": terms.tenant_id, "invoice_id": terms.invoice_id, "provider": terms.provider,
            "merchant_account": terms.merchant_account, "order_reference": terms.order_reference,
            "amount_minor": MONTHLY_PRICE_MINOR, "currency": CURRENCY,
            "expected_paid_through": expected, "next_paid_through": upcoming,
        }
        with self._engine.begin() as connection:
            # Serialize billing intentions for one tenant. Existing invoice reads
            # don't lock invoice rows, so settlement can keep invoice-first order.
            entitlement = connection.execute(select(entitlements.c.paid_through).where(
                entitlements.c.tenant_id == terms.tenant_id,
            ).with_for_update()).one_or_none()
            if entitlement is None:
                return InvoiceIssueDecision.CONFLICT
            existing = connection.execute(select(invoices).where(
                invoices.c.invoice_id == terms.invoice_id,
            )).mappings().one_or_none()
            if existing is not None:
                if all(existing[field] == value for field, value in fields.items()):
                    return InvoiceIssueDecision.ALREADY_ISSUED
                return InvoiceIssueDecision.CONFLICT
            if entitlement.paid_through != expected or connection.scalar(select(invoices.c.invoice_id).where(
                invoices.c.tenant_id == terms.tenant_id,
                invoices.c.expected_paid_through.is_not_distinct_from(expected),
            ).limit(1)) is not None:
                return InvoiceIssueDecision.CONFLICT
            issued = connection.scalar(insert(invoices).values(fields).on_conflict_do_nothing().returning(
                invoices.c.invoice_id,
            ))
            return InvoiceIssueDecision.ISSUED if issued is not None else InvoiceIssueDecision.CONFLICT

    def settle(self, verified: VerifiedSettlement) -> SettlementDecision:
        """Atomically record one verified payment and its server-owned target term."""
        with self._engine.begin() as connection:
            row = connection.execute(select(invoices).where(
                invoices.c.invoice_id == verified.invoice_id,
            ).with_for_update()).mappings().one_or_none()
            if row is None:
                return SettlementDecision.MISMATCH
            recorded = connection.scalar(select(captures.c.capture_reference).where(
                captures.c.invoice_id == verified.invoice_id,
            ))
            candidate = MonthlyInvoice(
                row["tenant_id"], row["invoice_id"], row["provider"], row["merchant_account"],
                row["order_reference"], row["amount_minor"], row["currency"], recorded,
            )
            decision = reconcile_monthly_invoice(candidate, verified)
            if decision is not SettlementDecision.ACCEPT:
                return decision

            entitlement = connection.execute(select(entitlements).where(
                entitlements.c.tenant_id == row["tenant_id"],
            ).with_for_update()).mappings().one()
            previous = entitlement["paid_through"]
            next_term = row["next_paid_through"]
            if (previous != row["expected_paid_through"] or next_term.utcoffset() is None
                    or (previous is not None and next_term <= previous)):
                return SettlementDecision.PAYMENT_CONFLICT

            capture = connection.scalar(insert(captures).values(
                invoice_id=row["invoice_id"], provider=row["provider"], merchant_account=row["merchant_account"],
                capture_reference=verified.capture_reference,
            ).on_conflict_do_nothing().returning(captures.c.invoice_id))
            if capture is None:
                return SettlementDecision.PAYMENT_CONFLICT
            connection.execute(update(entitlements).where(
                entitlements.c.tenant_id == row["tenant_id"],
            ).values(paid_through=next_term))
            connection.execute(insert(audit).values(
                invoice_id=row["invoice_id"], previous_paid_through=previous, paid_through=next_term,
            ))
            return SettlementDecision.ACCEPT
