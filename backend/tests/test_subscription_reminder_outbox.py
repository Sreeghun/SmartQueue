from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from threading import Event, get_ident
from time import monotonic, sleep
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, event, func, select, text

from app.subscription_reconciliation import SettlementDecision
from app.subscription_reminder_dispatch import VerifiedRenewal
from app.subscription_reminder_outbox import DisposableReminderOutbox, jobs, metadata
from test_subscription_settlement_ledger import END, ledger as ledger_fixture, seed

ledger = ledger_fixture


@pytest.fixture
def outbox(ledger, monkeypatch):
    engine, repository = ledger
    monkeypatch.setenv("SMARTQUEUE_ENABLE_REMINDER_OUTBOX_TEST", "true")
    metadata.create_all(engine)
    return engine, repository, DisposableReminderOutbox(engine)


def test_enqueue_and_claim_use_a_single_durable_key_and_recover_expired_lease(outbox):
    engine, repository, outbox = outbox
    payment = seed(engine)
    assert repository.settle(payment) is SettlementDecision.ACCEPT
    renewal = VerifiedRenewal(payment.tenant_id, True, True, END)
    due = END - timedelta(days=7)
    with ThreadPoolExecutor(max_workers=4) as pool:
        enqueued = list(pool.map(lambda _: outbox.enqueue(renewal, due), range(4)))
    job, = [job_id for job_id in enqueued if job_id is not None]
    reopened = DisposableReminderOutbox(engine)
    assert reopened.enqueue(renewal, due) is None
    with ThreadPoolExecutor(max_workers=4) as pool:
        claimed = list(pool.map(lambda _: outbox.claim(job, renewal, due), range(4)))
    first, = [claim for claim in claimed if claim is not None]
    assert first.notice.reminder.period_milestone == "2031-05-01T00:00:00.000000+00:00/7d"
    assert outbox.claim(job, renewal, first.expires_at - timedelta(microseconds=1)) is None
    reclaimed = reopened.claim(job, renewal, first.expires_at)
    assert reclaimed is not None and reclaimed.token != first.token
    with engine.connect() as db:
        assert db.scalar(select(func.count()).select_from(jobs).where(jobs.c.tenant_id == payment.tenant_id)) == 1


def test_stale_and_superseded_term_hints_fail_closed(outbox):
    engine, repository, outbox = outbox
    payment = seed(engine)
    assert repository.settle(payment) is SettlementDecision.ACCEPT
    current = VerifiedRenewal(payment.tenant_id, True, True, END)
    assert outbox.enqueue(replace(current, payment_verified=False), END - timedelta(days=7)) is None
    first = outbox.enqueue(current, END - timedelta(days=7))
    assert first is not None
    next_threshold = END - timedelta(days=3)
    old_lease = outbox.claim(first, current, next_threshold - timedelta(microseconds=1))
    assert old_lease is not None and old_lease.expires_at == next_threshold
    assert outbox.claim(first, current, next_threshold) is None
    second = outbox.enqueue(current, END - timedelta(days=3))
    assert second is not None
    assert outbox.claim(second, replace(current, active=False), END - timedelta(days=3)) is None
    next_end = END + timedelta(days=30)
    next_payment = seed(engine, payment.tenant_id, expected=END, next_term=next_end)
    assert repository.settle(next_payment) is SettlementDecision.ACCEPT
    assert outbox.claim(second, current, END - timedelta(days=3)) is None
    assert outbox.claim(second, replace(current, paid_through=next_end), next_end - timedelta(days=3)) is None
    new_job = outbox.enqueue(replace(current, paid_through=next_end), next_end - timedelta(days=3))
    assert new_job is not None


def test_outbox_rejects_unsettled_term_and_disallows_nonlocal_or_non_test(outbox, monkeypatch):
    engine, _, outbox = outbox
    unverified = seed(engine, expected=END, next_term=END + timedelta(days=30))
    renewal = VerifiedRenewal(unverified.tenant_id, True, True, END)
    assert outbox.enqueue(renewal, END - timedelta(days=3)) is None
    now = datetime(2031, 4, 27, tzinfo=UTC)
    assert outbox.enqueue(renewal, now.replace(tzinfo=None)) is None
    other = create_engine(engine.url.set(database="smartqueue_test"))
    try:
        with pytest.raises(ValueError, match="separate loopback"):
            DisposableReminderOutbox(other)
    finally:
        other.dispose()
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    with pytest.raises(ValueError, match="separate loopback"):
        DisposableReminderOutbox(engine)


def test_rehearsal_completion_is_terminal_and_only_exact_claim_can_complete(outbox):
    engine, repository, outbox = outbox
    payment = seed(engine)
    other = seed(engine)
    for fixture in (payment, other):
        assert repository.settle(fixture) is SettlementDecision.ACCEPT
    renewal = VerifiedRenewal(payment.tenant_id, True, True, END)
    due = END - timedelta(days=7)
    job = outbox.enqueue(renewal, due)
    assert job is not None
    claim = outbox.claim(job, renewal, due)
    assert claim is not None
    assert not outbox.complete_rehearsal(job, uuid4(), renewal, due)
    assert not outbox.complete_rehearsal(job, claim.token, replace(renewal, tenant_id=other.tenant_id), due)
    assert not outbox.complete_rehearsal(job, claim.token, renewal, due - timedelta(microseconds=1))
    with ThreadPoolExecutor(max_workers=4) as pool:
        completed = list(pool.map(lambda _: outbox.complete_rehearsal(job, claim.token, renewal, due), range(4)))
    assert completed.count(True) == 1
    reopened = DisposableReminderOutbox(engine)
    assert not reopened.complete_rehearsal(job, claim.token, renewal, due)
    assert reopened.claim(job, renewal, claim.expires_at) is None
    assert reopened.enqueue(renewal, due) is None
    with engine.connect() as db:
        row = db.execute(select(jobs).where(jobs.c.job_id == job)).mappings().one()
        assert (row["completion_kind"], row["rehearsal_completed_at"], row["claim_token"]) == (
            "rehearsal_only", due, None,
        )


def test_rehearsal_completion_rechecks_expiry_and_renewal_under_lock(outbox):
    engine, repository, outbox = outbox
    payment = seed(engine)
    assert repository.settle(payment) is SettlementDecision.ACCEPT
    renewal = VerifiedRenewal(payment.tenant_id, True, True, END)
    before_threshold = END - timedelta(days=3, microseconds=1)
    job = outbox.enqueue(renewal, before_threshold)
    assert job is not None
    lease = outbox.claim(job, renewal, before_threshold)
    assert lease is not None
    assert not outbox.complete_rehearsal(job, lease.token, renewal, lease.expires_at)
    new_job = outbox.enqueue(renewal, lease.expires_at)
    assert new_job is not None
    next_claim = outbox.claim(new_job, renewal, lease.expires_at)
    assert next_claim is not None
    newer_receipt = seed(engine, payment.tenant_id, expected=END, next_term=END + timedelta(days=30))
    assert repository.settle(newer_receipt) is SettlementDecision.ACCEPT
    assert not outbox.complete_rehearsal(new_job, next_claim.token, renewal, lease.expires_at)
    with engine.connect() as db:
        assert db.scalar(select(func.count()).select_from(jobs).where(
            jobs.c.tenant_id == payment.tenant_id, jobs.c.rehearsal_completed_at.is_not(None),
        )) == 0


def test_final_reminder_is_due_at_utc_boundary_and_stops_at_paid_through(outbox):
    engine, repository, outbox = outbox
    payment = seed(engine)
    assert repository.settle(payment) is SettlementDecision.ACCEPT
    renewal = VerifiedRenewal(payment.tenant_id, True, True, END)
    final_due = END - timedelta(days=1)
    tick = timedelta(microseconds=1)
    before = outbox.enqueue(renewal, final_due - tick)
    assert before is not None
    stale_lease = outbox.claim(before, renewal, final_due - tick)
    assert stale_lease is not None and stale_lease.expires_at == final_due
    assert outbox.claim(before, renewal, final_due) is None
    assert not outbox.complete_rehearsal(before, stale_lease.token, renewal, final_due)

    final_job = outbox.enqueue(renewal, final_due)
    assert final_job is not None and final_job != before
    assert outbox.enqueue(renewal, final_due) is None
    assert outbox.claim(final_job, renewal, final_due - tick) is None
    last_tick = END - tick
    lease = outbox.claim(final_job, renewal, last_tick)
    assert lease is not None and lease.expires_at == END
    assert lease.notice.reminder.days_before == 1
    cancelled = replace(renewal, active=False)
    assert not outbox.complete_rehearsal(final_job, lease.token, cancelled, last_tick)
    assert not outbox.complete_rehearsal(final_job, lease.token, renewal, END)
    assert outbox.claim(final_job, renewal, END) is None
    assert outbox.enqueue(renewal, END) is None

    with engine.connect() as db:
        rows = db.execute(select(jobs.c.days_before, jobs.c.due_at, jobs.c.rehearsal_completed_at).where(
            jobs.c.tenant_id == payment.tenant_id,
        ).order_by(jobs.c.due_at)).all()
    assert rows == [(3, END - timedelta(days=3), None), (1, final_due, None)]


def test_rolled_back_renewal_keeps_reminder_and_committed_renewal_is_tenant_local(outbox):
    engine, repository, outbox = outbox
    first, neighbor = seed(engine), seed(engine)
    for payment in (first, neighbor):
        assert repository.settle(payment) is SettlementDecision.ACCEPT
    current = VerifiedRenewal(first.tenant_id, True, True, END)
    independent = replace(current, tenant_id=neighbor.tenant_id)
    due = END - timedelta(days=1)
    first_job = outbox.enqueue(current, due)
    neighbor_job = outbox.enqueue(independent, due)
    assert first_job is not None and neighbor_job is not None and first_job != neighbor_job
    first_claim = outbox.claim(first_job, current, due)
    neighbor_claim = outbox.claim(neighbor_job, independent, due)
    assert first_claim is not None and neighbor_claim is not None

    next_end = END + timedelta(days=30)
    renewed = replace(current, paid_through=next_end)
    receipt = seed(engine, first.tenant_id, expected=END, next_term=next_end)

    def interrupt_audit(_, __, statement, *args):
        if statement.startswith("INSERT INTO platform_settlement_audit "):
            raise RuntimeError("Synthetic renewal audit unavailable")

    event.listen(engine, "before_cursor_execute", interrupt_audit)
    try:
        with pytest.raises(RuntimeError, match="Synthetic renewal audit unavailable"):
            repository.settle(receipt)
    finally:
        event.remove(engine, "before_cursor_execute", interrupt_audit)

    assert outbox.enqueue(renewed, next_end - timedelta(days=1)) is None
    assert outbox.complete_rehearsal(first_job, first_claim.token, current, due)
    assert repository.settle(receipt) is SettlementDecision.ACCEPT
    assert outbox.complete_rehearsal(neighbor_job, neighbor_claim.token, independent, due)
    assert outbox.enqueue(current, due) is None
    replacement_job = outbox.enqueue(renewed, next_end - timedelta(days=1))
    assert replacement_job is not None and replacement_job not in {first_job, neighbor_job}
    with engine.connect() as db:
        rows = db.execute(select(
            jobs.c.job_id, jobs.c.tenant_id, jobs.c.paid_through, jobs.c.completion_kind,
        ).where(jobs.c.tenant_id.in_([first.tenant_id, neighbor.tenant_id]))).all()
    assert set(rows) == {
        (first_job, first.tenant_id, END, "rehearsal_only"),
        (neighbor_job, neighbor.tenant_id, END, "rehearsal_only"),
        (replacement_job, first.tenant_id, next_end, None),
    }


def test_inactive_tenant_cannot_complete_an_acquired_reminder_lease(outbox):
    engine, repository, outbox = outbox
    paused_payment, neighbor_payment = seed(engine), seed(engine)
    for payment in (paused_payment, neighbor_payment):
        assert repository.settle(payment) is SettlementDecision.ACCEPT
    active = VerifiedRenewal(paused_payment.tenant_id, True, True, END)
    neighbor = VerifiedRenewal(neighbor_payment.tenant_id, True, True, END)
    due = END - timedelta(days=3)
    first = outbox.enqueue(active, due)
    second = outbox.enqueue(neighbor, due)
    assert first is not None and second is not None
    first_claim = outbox.claim(first, active, due)
    second_claim = outbox.claim(second, neighbor, due)
    assert first_claim is not None and second_claim is not None

    now = due + timedelta(seconds=1)
    paused = replace(active, active=False)
    assert not outbox.complete_rehearsal(first, first_claim.token, paused, now)
    assert outbox.complete_rehearsal(second, second_claim.token, neighbor, now)

    with engine.connect() as db:
        first_row = db.execute(select(jobs).where(jobs.c.job_id == first)).mappings().one()
        second_row = db.execute(select(jobs).where(jobs.c.job_id == second)).mappings().one()
    assert first_row["claim_token"] == first_claim.token
    assert first_row["claim_expires_at"] == first_claim.expires_at
    assert first_row["rehearsal_completed_at"] is None
    assert first_row["completion_kind"] is None
    assert second_row["rehearsal_completed_at"] == now
    assert second_row["completion_kind"] == "rehearsal_only"


def test_completion_waits_for_committing_renewal_and_does_not_touch_neighbor(outbox):
    engine, repository, outbox = outbox
    first, neighbor = seed(engine), seed(engine)
    for payment in (first, neighbor):
        assert repository.settle(payment) is SettlementDecision.ACCEPT
    current = VerifiedRenewal(first.tenant_id, True, True, END)
    independent = replace(current, tenant_id=neighbor.tenant_id)
    due = END - timedelta(days=1)
    old_job = outbox.enqueue(current, due)
    neighbor_job = outbox.enqueue(independent, due)
    assert old_job is not None and neighbor_job is not None
    old_claim = outbox.claim(old_job, current, due)
    neighbor_claim = outbox.claim(neighbor_job, independent, due)
    assert old_claim is not None and neighbor_claim is not None

    next_end = END + timedelta(days=30)
    renewed = replace(current, paid_through=next_end)
    new_receipt = seed(engine, first.tenant_id, expected=END, next_term=next_end)
    renewal_locked = Event()
    completion_started = Event()
    release_renewal = Event()
    pids = {}
    completion_thread = None

    def pause_before_audit(connection, _, statement, *args):
        if statement.startswith("INSERT INTO platform_settlement_audit "):
            pids["renewal"] = connection.connection.driver_connection.info.backend_pid
            renewal_locked.set()
            assert release_renewal.wait(10), "Timed out waiting to release synthetic renewal"
        elif get_ident() == completion_thread and "FROM platform_entitlements" in statement and "FOR UPDATE" in statement:
            pids["completion"] = connection.connection.driver_connection.info.backend_pid
            completion_started.set()

    def complete_old():
        nonlocal completion_thread
        completion_thread = get_ident()
        return outbox.complete_rehearsal(old_job, old_claim.token, current, due)

    event.listen(engine, "before_cursor_execute", pause_before_audit)
    try:
        with ThreadPoolExecutor(max_workers=3) as pool:
            settling = pool.submit(repository.settle, new_receipt)
            try:
                assert renewal_locked.wait(5)
                completing = pool.submit(complete_old)
                assert completion_started.wait(5)
                with engine.connect() as observer:
                    until = monotonic() + 3
                    while monotonic() < until:
                        blockers = observer.scalar(text("SELECT pg_blocking_pids(:pid)"), {"pid": pids["completion"]})
                        if pids["renewal"] in blockers:
                            break
                        sleep(0.02)
                    else:
                        pytest.fail("Reminder completion did not wait for the renewal entitlement lock")
                assert not completing.done()
                other = pool.submit(outbox.complete_rehearsal, neighbor_job, neighbor_claim.token, independent, due)
                assert other.result(timeout=3)
            finally:
                release_renewal.set()
            assert settling.result(timeout=5) is SettlementDecision.ACCEPT
            assert not completing.result(timeout=5)
    finally:
        event.remove(engine, "before_cursor_execute", pause_before_audit)

    assert repository.settle(new_receipt) is SettlementDecision.ALREADY_RECORDED
    assert outbox.claim(old_job, current, due) is None
    next_due = next_end - timedelta(days=1)
    replacement = outbox.enqueue(renewed, next_due)
    assert replacement is not None and replacement not in {old_job, neighbor_job}
    assert outbox.enqueue(renewed, next_due) is None
    with engine.connect() as db:
        rows = db.execute(select(jobs.c.job_id, jobs.c.claim_token, jobs.c.completion_kind).where(
            jobs.c.job_id.in_([old_job, neighbor_job, replacement]),
        )).all()
    assert set(rows) == {
        (old_job, old_claim.token, None),
        (neighbor_job, None, "rehearsal_only"),
        (replacement, None, None),
    }
