"""Provider-free renewal notice planning; no messages are sent here."""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from uuid import UUID

from .subscription_entitlement import GRACE_PERIOD, ExpiryReminder, expiry_reminder


class NoticeState(StrEnum):
    QUEUED = "queued"
    RETRYABLE = "retryable"
    SENT = "sent"
    CLOSED = "closed"


@dataclass(frozen=True)
class VerifiedRenewal:
    tenant_id: UUID
    active: bool
    payment_verified: bool
    paid_through: datetime | None


@dataclass(frozen=True)
class RenewalNotice:
    tenant_id: UUID
    reminder: ExpiryReminder
    access_cutoff: datetime

    @property
    def key(self) -> tuple[UUID, str]:
        return self.tenant_id, self.reminder.period_milestone


def latest_notice(renewal: VerifiedRenewal, now: datetime) -> RenewalNotice | None:
    reminder = expiry_reminder(
        tenant_active=renewal.active, paid_through=renewal.paid_through,
        payment_verified=renewal.payment_verified, now=now,
    )
    if reminder is None:
        return None
    try:
        access_cutoff = reminder.paid_through + GRACE_PERIOD
    except OverflowError:
        return None
    return RenewalNotice(renewal.tenant_id, reminder, access_cutoff)


def enqueue_candidate(
    renewal: VerifiedRenewal, now: datetime, ledger: Mapping[tuple[UUID, str], NoticeState],
) -> RenewalNotice | None:
    """Skip anything already recorded; retries belong to the existing job.

    Persistent enqueue must use a unique key and handle concurrent inserts.
    """
    draft = latest_notice(renewal, now)
    return draft if draft is not None and draft.key not in ledger else None


def delivery_is_current(
    queued: RenewalNotice, current: VerifiedRenewal, now: datetime, state: NoticeState,
) -> bool:
    """Recheck authoritative paid-through and milestone immediately before dispatch.

    A persistent worker must acquire a delivery claim and use provider
    idempotency. An already-sent/closed job, earlier milestone, inactive
    business, stale period or mismatched business is never eligible.
    """
    return (
        isinstance(state, NoticeState) and state in (NoticeState.QUEUED, NoticeState.RETRYABLE)
        and queued == latest_notice(current, now)
    )
