from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from os import environ
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, select, update
from sqlalchemy.exc import IntegrityError

from app.onboarding_preparation_draft import (
    DisposablePreparationDrafts,
    DraftConflict,
    DraftScope,
    PreparationDraft,
    PreparationStep,
    bindings,
    drafts,
    metadata,
)


@pytest.fixture
def repository(monkeypatch):
    url = environ.get("TEST_ONBOARDING_DRAFT_URL")
    if not url:
        pytest.skip("Requires a disposable loopback onboarding draft database")
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("SMARTQUEUE_ENABLE_ONBOARDING_DRAFT_TEST", "true")
    engine = create_engine(url)
    try:
        repo = DisposablePreparationDrafts(engine)
        metadata.create_all(engine)
        yield engine, repo
    finally:
        engine.dispose()


def bound(engine, account=None):
    scope = DraftScope(account or uuid4(), uuid4())
    with engine.begin() as conn:
        conn.execute(bindings.insert().values(account_id=scope.account_id, request_id=scope.request_id))
    return scope


def test_progress_is_durable_and_cannot_reach_another_request_or_account(repository):
    engine, repo = repository
    scope = bound(engine)
    same_account_other_request = bound(engine, scope.account_id)
    other = bound(engine)
    assert repo.read(scope) is None
    assert repo.open(scope) == PreparationDraft((), 1)
    assert repo.open(same_account_other_request) == PreparationDraft((), 1)
    invalid = replace(other, request_id=scope.request_id)
    assert repo.open(invalid) is None and repo.read(invalid) is None
    assert repo.save(invalid, expected_revision=1, completed_steps=(PreparationStep.SERVICES,)) is None
    saved = repo.save(scope, expected_revision=1,
                      completed_steps=(PreparationStep.SERVICES, PreparationStep.BUSINESS_BASICS))
    assert saved == PreparationDraft((PreparationStep.BUSINESS_BASICS, PreparationStep.SERVICES), 2)
    reopened = DisposablePreparationDrafts(engine)
    assert reopened.read(scope) == reopened.open(scope) == saved
    assert reopened.read(same_account_other_request) == PreparationDraft((), 1)
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(update(bindings).where(bindings.c.request_id == scope.request_id).values(account_id=other.account_id))
    with engine.begin() as conn:
        conn.execute(update(bindings).where(bindings.c.request_id == scope.request_id).values(active=False))
    assert reopened.read(scope) is None
    assert reopened.open(scope) is None
    assert reopened.save(scope, expected_revision=2, completed_steps=()) is None
    with engine.connect() as conn:
        assert conn.scalar(select(drafts.c.revision).where(drafts.c.request_id == scope.request_id)) == 2


def test_parallel_open_is_idempotent_and_a_stale_save_cannot_overwrite(repository):
    engine, repo = repository
    scope = bound(engine)
    with ThreadPoolExecutor(max_workers=4) as pool:
        assert list(pool.map(lambda _: repo.open(scope), range(4))) == [PreparationDraft((), 1)] * 4

    def save(step):
        try:
            return repo.save(scope, expected_revision=1, completed_steps=(step,))
        except DraftConflict:
            return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        edits = list(pool.map(save, (PreparationStep.STAFF_SETUP, PreparationStep.OPERATING_HOURS)))
    winner, = [draft for draft in edits if draft is not None]
    assert winner.revision == 2
    assert repo.read(scope) == winner


def test_only_fixed_nonfinancial_steps_and_local_test_mode_are_allowed(repository, monkeypatch):
    engine, repo = repository
    scope = bound(engine)
    for invalid in (("bank_details",), (PreparationStep.SERVICES, PreparationStep.SERVICES)):
        with pytest.raises(ValueError, match="checklist steps"):
            repo.save(scope, expected_revision=1, completed_steps=invalid)
    with pytest.raises(ValueError, match="revision"):
        repo.save(scope, expected_revision=True, completed_steps=())
    assert repo.open(scope) == PreparationDraft((), 1)
    other_db = create_engine(engine.url.set(database="smartqueue_test"))
    try:
        with pytest.raises(ValueError, match="separate loopback"):
            DisposablePreparationDrafts(other_db)
    finally:
        other_db.dispose()
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    with pytest.raises(ValueError, match="separate loopback"):
        DisposablePreparationDrafts(engine)
