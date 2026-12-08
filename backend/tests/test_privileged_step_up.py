from __future__ import annotations

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, datetime
from threading import Lock
from uuid import UUID, uuid4

import pytest

from app.privileged_step_up import (
    ATTEMPT_LIMIT,
    ATTEMPT_WINDOW,
    GRANT_TTL,
    Action,
    Binding,
    FactorState,
    GrantRecord,
    StepUp,
    Transaction,
)


class MemoryStore:
    def __init__(self, binding: Binding) -> None:
        self.allowed = {binding}
        self.factors = {binding.user_id: FactorState(uuid4(), b"synthetic-sealed-payload")}
        self.grants: dict[bytes, GrantRecord] = {}
        self.calls = 0
        self.lock = Lock()

    @contextmanager
    def atomic(self, _binding: Binding) -> Iterator[Transaction]:
        with self.lock:
            before = self.factors.copy(), self.grants.copy(), self.calls
            try:
                yield self
            except Exception:
                self.factors, self.grants, self.calls = before
                raise

    def authorized(self, binding: Binding, _now: datetime) -> bool:
        return binding in self.allowed

    def factor(self, user_id: UUID) -> FactorState | None:
        return self.factors.get(user_id)

    def save_factor(self, user_id: UUID, factor: FactorState) -> None:
        self.factors[user_id] = factor

    def grant(self, digest: bytes) -> GrantRecord | None:
        return self.grants.get(digest)

    def insert_grant(self, digest: bytes, grant: GrantRecord) -> None:
        if digest in self.grants:
            raise RuntimeError("Duplicate grant digest")
        self.grants[digest] = grant

    def mark_consumed(self, digest: bytes) -> None:
        self.grants[digest] = replace(self.grants[digest], consumed=True)

    def effect(self, tx: Transaction) -> None:
        assert tx is self
        self.calls += 1


class StubVerifier:
    """Synthetic counter matcher, not an OTP or crypto implementation."""

    counter: int | None = 100
    calls = 0
    unavailable = False

    def match_counter(self, _user_id: UUID, _factor: FactorState, code: str, _now: datetime) -> int | None:
        self.calls += 1
        if self.unavailable:
            raise RuntimeError("synthetic verifier outage")
        return self.counter if code == "123456" else None


class Setup:
    def __init__(self) -> None:
        self.binding = Binding(uuid4(), uuid4(), uuid4(), Action.MANAGE_STAFF, "a" * 64)
        self.store = MemoryStore(self.binding)
        self.verifier = StubVerifier()
        self.now = datetime(2026, 1, 1, tzinfo=UTC)
        self.service = StepUp(self.store, self.verifier, b"test-key" * 4, lambda: self.now)


def test_grant_is_digest_only_and_consumed_once() -> None:
    s = Setup()
    issued = s.service.issue(s.binding, "123456")
    assert issued
    assert issued.expires_at == s.now + GRANT_TTL
    assert issued.token not in repr(issued)
    assert issued.token not in repr(s.store.grants)
    assert len(next(iter(s.store.grants))) == 32
    assert s.service.consume(s.binding, issued.token, s.store.effect)
    assert not s.service.consume(s.binding, issued.token, s.store.effect)
    assert s.store.calls == 1


@pytest.mark.parametrize("field", ["user_id", "session_id", "tenant_id", "action", "mutation_digest"])
def test_grant_is_bound_to_exact_authorization(field: str) -> None:
    s = Setup()
    issued = s.service.issue(s.binding, "123456")
    assert issued
    other_value = {
        "action": Action.MANAGE_MFA,
        "mutation_digest": "b" * 64,
    }.get(field, uuid4())
    other = replace(s.binding, **{field: other_value})  # type: ignore[arg-type]
    s.store.allowed.add(other)
    assert not s.service.consume(other, issued.token, s.store.effect)
    assert s.service.consume(s.binding, issued.token, s.store.effect)


def test_live_authorization_is_required_at_both_boundaries() -> None:
    s = Setup()
    s.store.allowed.clear()
    assert s.service.issue(s.binding, "123456") is None
    assert s.verifier.calls == 0
    s.store.allowed.add(s.binding)
    issued = s.service.issue(s.binding, "123456")
    assert issued
    s.store.allowed.clear()
    assert not s.service.consume(s.binding, issued.token, s.store.effect)
    assert not s.store.calls


def test_otp_replay_and_older_counters_denied_across_sessions() -> None:
    s = Setup()
    other = replace(s.binding, session_id=uuid4())
    s.store.allowed.add(other)
    assert s.service.issue(s.binding, "123456")
    assert s.service.issue(other, "123456") is None
    s.verifier.counter = 99
    assert s.service.issue(other, "123456") is None
    s.verifier.counter = 101
    assert s.service.issue(other, "123456")


def test_attempt_limit_applies_across_sessions_and_recovers_after_window() -> None:
    s = Setup()
    other = replace(s.binding, session_id=uuid4())
    s.store.allowed.add(other)
    for _ in range(ATTEMPT_LIMIT):
        assert s.service.issue(s.binding, "000000") is None
    assert s.service.issue(other, "123456") is None
    assert s.verifier.calls == ATTEMPT_LIMIT
    s.now += ATTEMPT_WINDOW
    assert s.service.issue(other, "123456")


def test_grant_expires_and_malformed_token_does_not_run_effect() -> None:
    s = Setup()
    issued = s.service.issue(s.binding, "123456")
    assert issued
    assert not s.service.consume(s.binding, "not-a-grant", s.store.effect)
    s.now = issued.expires_at
    assert not s.service.consume(s.binding, issued.token, s.store.effect)
    assert not s.store.calls


def test_factor_replacement_invalidates_grants_and_missing_factor_denies_issue() -> None:
    s = Setup()
    issued = s.service.issue(s.binding, "123456")
    assert issued
    s.store.factors[s.binding.user_id] = FactorState(uuid4(), b"replacement")
    assert not s.service.consume(s.binding, issued.token, s.store.effect)
    s.store.factors.clear()
    assert s.service.issue(s.binding, "123456") is None


def test_invalid_codes_and_verifier_errors_fail_closed() -> None:
    s = Setup()
    assert s.service.issue(s.binding, "１２３４５６") is None
    assert s.verifier.calls == 0
    s.verifier.unavailable = True
    assert s.service.issue(s.binding, "123456") is None
    assert s.store.grants == {}
    assert s.store.factors[s.binding.user_id].failed_attempts == 2


def test_concurrent_issuance_and_consumption_each_have_one_winner() -> None:
    s = Setup()
    with ThreadPoolExecutor(max_workers=8) as pool:
        attempted = list(pool.map(lambda _: s.service.issue(s.binding, "123456"), range(8)))
        grants = [grant for grant in attempted if grant is not None]
        assert len(grants) == 1
        token = grants[0].token
        outcomes = list(pool.map(
            lambda _: s.service.consume(s.binding, token, s.store.effect), range(8)
        ))
    assert sum(outcomes) == s.store.calls == 1


def test_effect_failure_rolls_back_grant_and_mutation() -> None:
    s = Setup()
    issued = s.service.issue(s.binding, "123456")
    assert issued

    def broken_effect(tx: Transaction) -> None:
        s.store.effect(tx)
        raise RuntimeError("synthetic mutation failure")

    with pytest.raises(RuntimeError, match="synthetic mutation failure"):
        s.service.consume(s.binding, issued.token, broken_effect)
    assert not s.store.calls
    assert s.service.consume(s.binding, issued.token, s.store.effect)
    assert s.store.calls == 1


def test_rejects_short_key_and_noncanonical_mutation_digest() -> None:
    s = Setup()
    with pytest.raises(ValueError, match="32-byte key"):
        StepUp(s.store, s.verifier, b"too short")
    with pytest.raises(ValueError, match="SHA-256"):
        replace(s.binding, mutation_digest="z" * 64)
