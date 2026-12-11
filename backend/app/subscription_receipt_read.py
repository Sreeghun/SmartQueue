"""Owner-scoped subscription receipts from the disposable ledger only."""

import os
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.engine import Engine

from .subscription_billing_policy import VerifiedBillingMembership, can_manage_subscription
from .subscription_entitlement import CURRENCY, MONTHLY_PRICE_MINOR
from .subscription_settlement_ledger import DATABASE, audit, captures, invoices


@dataclass(frozen=True, slots=True)
class SubscriptionReceipt:
    invoice_id: UUID
    amount_minor: int
    currency: str
    paid_through: datetime | None
    settled_at: datetime | None

    @property
    def settled(self) -> bool:
        return self.settled_at is not None


class InconsistentSubscriptionReceipt(RuntimeError):
    """A partial or contradictory ledger entry is not proof of payment."""


class DisposableSubscriptionReceiptReader:
    def __init__(self, engine: Engine):
        url = engine.url
        if (os.environ.get("SMARTQUEUE_ENV") != "test"
                or os.environ.get("SMARTQUEUE_ENABLE_SUBSCRIPTION_RECEIPT_READ_TEST") != "true"
                or url.drivername != "postgresql+psycopg" or url.database != DATABASE
                or url.host not in {"127.0.0.1", "::1"} or url.query):
            raise ValueError("Receipt rehearsal requires explicit opt-in and its separate loopback test database")
        self._engine = engine

    def read(
        self, *, session_account_id: UUID | None, target_tenant_id: UUID, invoice_id: UUID,
        membership: VerifiedBillingMembership | None,
    ) -> SubscriptionReceipt | None:
        """Do not read at all unless the owner policy passes for this tenant."""
        if not can_manage_subscription(
            session_account_id=session_account_id, target_tenant_id=target_tenant_id, membership=membership,
        ):
            return None
        # Read one snapshot; retain past receipts after later renewals, without
        # mistaking the old paid-through for the current access entitlement.
        query = select(
            invoices.c.invoice_id, invoices.c.amount_minor, invoices.c.currency,
            invoices.c.expected_paid_through, invoices.c.next_paid_through,
            captures.c.invoice_id.label("capture_invoice"),
            (captures.c.provider == invoices.c.provider).label("provider_matches"),
            (captures.c.merchant_account == invoices.c.merchant_account).label("merchant_matches"),
            audit.c.previous_paid_through, audit.c.paid_through, audit.c.recorded_at,
        ).select_from(
            invoices.outerjoin(captures, captures.c.invoice_id == invoices.c.invoice_id)
            .outerjoin(audit, audit.c.invoice_id == captures.c.invoice_id),
        ).where(invoices.c.tenant_id == target_tenant_id, invoices.c.invoice_id == invoice_id)
        with self._engine.begin() as connection:
            connection.execute(text("SET TRANSACTION READ ONLY"))
            row = connection.execute(query).mappings().one_or_none()
        if row is None:
            return None
        if row["amount_minor"] != MONTHLY_PRICE_MINOR or row["currency"] != CURRENCY:
            raise InconsistentSubscriptionReceipt("Subscription receipt cannot be verified")
        paid, settled = row["paid_through"], row["recorded_at"]
        if row["capture_invoice"] is not None:
            if (not row["provider_matches"] or not row["merchant_matches"] or paid is None or settled is None
                    or paid != row["next_paid_through"]
                    or row["previous_paid_through"] != row["expected_paid_through"]):
                raise InconsistentSubscriptionReceipt("Subscription receipt cannot be verified")
            paid, settled = paid.astimezone(UTC), settled.astimezone(UTC)
        return SubscriptionReceipt(row["invoice_id"], row["amount_minor"], row["currency"], paid, settled)
