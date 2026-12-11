from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest

from app.subscription_reminder_dispatch import (
    NoticeState,
    VerifiedRenewal,
    delivery_is_current,
    enqueue_candidate,
    latest_notice,
)

END = datetime(2027, 1, 10, 9, tzinfo=UTC)
RENEWAL = VerifiedRenewal(UUID(int=11), True, True, END)


def test_worker_uses_only_most_recent_reached_milestone_after_downtime() -> None:
    now = END - timedelta(hours=6)
    job = enqueue_candidate(RENEWAL, now, {})
    assert job is not None
    assert job.reminder.days_before == 1
    assert job.access_cutoff == END + timedelta(hours=72)
    assert delivery_is_current(job, RENEWAL, now, NoticeState.QUEUED)


@pytest.mark.parametrize("state", list(NoticeState))
def test_ledger_prevents_duplicate_enqueue_but_keeps_valid_retries(state: NoticeState) -> None:
    now = END - timedelta(days=3)
    job = enqueue_candidate(RENEWAL, now, {})
    assert job is not None
    assert enqueue_candidate(RENEWAL, now, {job.key: state}) is None
    assert delivery_is_current(job, RENEWAL, now, state) is (state in (NoticeState.QUEUED, NoticeState.RETRYABLE))


@pytest.mark.parametrize("renewal", [
    replace(RENEWAL, paid_through=END + timedelta(days=30)),
    replace(RENEWAL, active=False),
    replace(RENEWAL, payment_verified=False),
    replace(RENEWAL, tenant_id=UUID(int=22)),
])
def test_durable_worker_must_suppress_stale_or_ineligible_jobs(renewal: VerifiedRenewal) -> None:
    now = END - timedelta(days=1)
    job = latest_notice(RENEWAL, now)
    assert job is not None
    assert not delivery_is_current(job, renewal, now, NoticeState.RETRYABLE)


def test_earlier_job_is_ineligible_when_new_milestone_or_expiry_arrives() -> None:
    early = latest_notice(RENEWAL, END - timedelta(days=7))
    assert early is not None
    assert not delivery_is_current(early, RENEWAL, END - timedelta(days=3), NoticeState.RETRYABLE)
    assert not delivery_is_current(early, RENEWAL, END, NoticeState.QUEUED)
    assert latest_notice(RENEWAL, END) is None
    assert latest_notice(RENEWAL, END + timedelta(hours=1)) is None


def test_another_business_at_the_same_paid_through_gets_its_own_key() -> None:
    now = END - timedelta(days=3)
    first = latest_notice(RENEWAL, now)
    assert first is not None
    other = replace(RENEWAL, tenant_id=UUID(int=23))
    second = enqueue_candidate(other, now, {first.key: NoticeState.SENT})
    assert second is not None
    assert second.key != first.key
    assert second.reminder == first.reminder
