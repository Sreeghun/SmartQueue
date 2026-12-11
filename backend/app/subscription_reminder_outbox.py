"""Durable, isolated renewal work preparation. No messages or delivery adapters."""

import os
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint, Column, DateTime, Integer, MetaData, String, Table, UniqueConstraint, Uuid, select, update,
)
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Connection, Engine, RowMapping

from .subscription_reminder_dispatch import RenewalNotice, VerifiedRenewal, latest_notice
from .subscription_settlement_ledger import DATABASE, audit, entitlements, invoices

metadata = MetaData()
jobs = Table(
    "platform_subscription_reminder_outbox", metadata,
    Column("job_id", Uuid, primary_key=True),
    Column("tenant_id", Uuid, nullable=False),
    Column("paid_through", DateTime(timezone=True), nullable=False),
    Column("days_before", Integer, nullable=False),
    Column("due_at", DateTime(timezone=True), nullable=False),
    Column("claim_token", Uuid),
    Column("claim_started_at", DateTime(timezone=True)),
    Column("rehearsal_completed_at", DateTime(timezone=True)),
    Column("completion_kind", String(20)),
    Column("claim_expires_at", DateTime(timezone=True)),
    UniqueConstraint("tenant_id", "paid_through", "days_before"),
    CheckConstraint("days_before IN (1, 3, 7)"),
    CheckConstraint("(claim_token IS NULL) = (claim_expires_at IS NULL)"),
    CheckConstraint("(claim_token IS NULL) = (claim_started_at IS NULL)"),
    CheckConstraint("claim_started_at IS NULL OR claim_started_at < claim_expires_at"),
    CheckConstraint("(rehearsal_completed_at IS NULL) = (completion_kind IS NULL)"),
    CheckConstraint("completion_kind IS NULL OR (completion_kind = 'rehearsal_only' AND claim_token IS NULL)"),
)
LEASE = timedelta(seconds=45)


@dataclass(frozen=True)
class ReminderClaim:
    job_id: UUID
    token: UUID
    expires_at: datetime
    notice: RenewalNotice


class DisposableReminderOutbox:
    def __init__(self, engine: Engine):
        url = engine.url
        if (os.environ.get("SMARTQUEUE_ENV") != "test"
                or os.environ.get("SMARTQUEUE_ENABLE_REMINDER_OUTBOX_TEST") != "true"
                or url.drivername != "postgresql+psycopg" or url.database != DATABASE
                or url.host not in {"127.0.0.1", "::1"} or url.query):
            raise ValueError("Reminder rehearsal requires explicit opt-in and its separate loopback test database")
        self._engine = engine

    @staticmethod
    def _current_notice(
        connection: Connection, renewal: VerifiedRenewal, now: datetime,
    ) -> RenewalNotice | None:
        # Keep the same tenant entitlement lock across fact check and mutation.
        # A verified caller snapshot must match the current persisted, audited term.
        candidate = latest_notice(renewal, now)
        if candidate is None:
            return None
        current = connection.scalar(select(entitlements.c.paid_through).where(
            entitlements.c.tenant_id == renewal.tenant_id,
        ).with_for_update())
        if current != candidate.reminder.paid_through:
            return None
        settled = connection.scalar(select(audit.c.invoice_id).join(
            invoices, invoices.c.invoice_id == audit.c.invoice_id,
        ).where(invoices.c.tenant_id == renewal.tenant_id, audit.c.paid_through == current).limit(1))
        return candidate if settled is not None else None

    def enqueue(self, renewal: VerifiedRenewal, now: datetime) -> UUID | None:
        """Return the new job only on first enqueue; the unique key is permanent."""
        with self._engine.begin() as connection:
            notice = self._current_notice(connection, renewal, now)
            if notice is None:
                return None
            reminder = notice.reminder
            return connection.scalar(insert(jobs).values(
                job_id=uuid4(), tenant_id=renewal.tenant_id, paid_through=reminder.paid_through,
                days_before=reminder.days_before, due_at=reminder.due_at,
            ).on_conflict_do_nothing().returning(jobs.c.job_id))

    @staticmethod
    def _locked_job(connection: Connection, job_id: UUID, tenant_id: UUID) -> RowMapping | None:
        return connection.execute(select(jobs).where(
            jobs.c.job_id == job_id, jobs.c.tenant_id == tenant_id,
        ).with_for_update()).mappings().one_or_none()

    @staticmethod
    def _matches_notice(row: RowMapping, notice: RenewalNotice) -> bool:
        reminder = notice.reminder
        return (row["paid_through"], row["days_before"], row["due_at"]) == (
            reminder.paid_through, reminder.days_before, reminder.due_at,
        )

    def claim(self, job_id: UUID, renewal: VerifiedRenewal, now: datetime) -> ReminderClaim | None:
        """Acquire at most one reversible lease, explicitly scoped to a tenant/job."""
        if now.utcoffset() != timedelta(0):
            return None
        now = now.astimezone(UTC)
        with self._engine.begin() as connection:
            notice = self._current_notice(connection, renewal, now)
            if notice is None:
                return None
            row = self._locked_job(connection, job_id, renewal.tenant_id)
            if (row is None or row["rehearsal_completed_at"] is not None
                    or now < row["due_at"] or not self._matches_notice(row, notice)):
                return None
            if row["claim_expires_at"] is not None and now < row["claim_expires_at"]:
                return None
            token = uuid4()
            next_threshold = {7: 3, 3: 1, 1: 0}[notice.reminder.days_before]
            eligibility_end = notice.reminder.paid_through - timedelta(days=next_threshold)
            expires = now + min(LEASE, eligibility_end - now)
            connection.execute(update(jobs).where(jobs.c.job_id == job_id).values(
                claim_token=token, claim_started_at=now, claim_expires_at=expires,
            ))
            return ReminderClaim(job_id, token, expires, notice)


    def complete_rehearsal(
        self, job_id: UUID, lease_token: UUID, renewal: VerifiedRenewal, now: datetime,
    ) -> bool:
        """Record one local simulation completion. This never records or initiates a send."""
        if now.utcoffset() != timedelta(0):
            return False
        now = now.astimezone(UTC)
        with self._engine.begin() as connection:
            notice = self._current_notice(connection, renewal, now)
            if notice is None:
                return False
            row = self._locked_job(connection, job_id, renewal.tenant_id)
            if (row is None or row["rehearsal_completed_at"] is not None
                    or not self._matches_notice(row, notice) or row["claim_token"] != lease_token
                    or row["claim_started_at"] is None or row["claim_expires_at"] is None
                    or not row["claim_started_at"] <= now < row["claim_expires_at"]):
                return False
            connection.execute(update(jobs).where(jobs.c.job_id == job_id).values(
                rehearsal_completed_at=now, completion_kind="rehearsal_only",
                claim_token=None, claim_started_at=None, claim_expires_at=None,
            ))
            return True
