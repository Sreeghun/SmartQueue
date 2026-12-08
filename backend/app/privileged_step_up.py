"""Inactive privileged step-up service; adapters must be supplied before use."""

from __future__ import annotations

import hmac
import re
import secrets
from collections.abc import Callable
from contextlib import AbstractContextManager
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from typing import Protocol
from uuid import UUID

ATTEMPT_LIMIT = 5
ATTEMPT_WINDOW = timedelta(minutes=5)
GRANT_TTL = timedelta(minutes=2)


class Action(StrEnum):
    MANAGE_STAFF = "manage_staff"
    MANAGE_VERIFICATION = "manage_verification"
    MANAGE_MFA = "manage_mfa"


@dataclass(frozen=True)
class Binding:
    """Create internally from authenticated IDs and the exact server-side mutation."""

    user_id: UUID
    session_id: UUID
    tenant_id: UUID
    action: Action
    mutation_digest: str

    def __post_init__(self) -> None:
        if not re.fullmatch(r"[0-9a-f]{64}", self.mutation_digest):
            raise ValueError("Expected a canonical SHA-256 mutation digest")


@dataclass(frozen=True)
class FactorState:
    version: UUID
    sealed_payload: bytes = field(repr=False)
    last_counter: int | None = None
    failed_attempts: int = 0
    attempt_window_end: datetime | None = None


@dataclass(frozen=True)
class GrantRecord:
    binding: Binding
    factor_version: UUID
    expires_at: datetime
    consumed: bool = False


@dataclass(frozen=True)
class IssuedGrant:
    token: str = field(repr=False)
    expires_at: datetime


class Verifier(Protocol):
    def match_counter(self, user_id: UUID, factor: FactorState, code: str, now: datetime) -> int | None:
        """Authenticate/decrypt sealed payload, verify OTP within a bounded window.

        The production adapter must use vetted crypto/OTP implementations and return
        the matched time step only. Never retain or log the seed or submitted code.
        """
        ...


class Transaction(Protocol):
    def authorized(self, binding: Binding, now: datetime) -> bool:
        """Verify live session ownership and current action-specific tenant permission."""
        ...

    def factor(self, user_id: UUID) -> FactorState | None:
        """Return the current active factor; disabled or missing factors return None."""
        ...

    def save_factor(self, user_id: UUID, factor: FactorState) -> None: ...

    def grant(self, digest: bytes) -> GrantRecord | None: ...

    def insert_grant(self, digest: bytes, grant: GrantRecord) -> None:
        """Insert without overwrite. An existing digest must abort the transaction."""
        ...

    def mark_consumed(self, digest: bytes) -> None: ...


class Store(Protocol):
    def atomic(self, binding: Binding) -> AbstractContextManager[Transaction]:
        """Serialize per-user factor, authorization and grant state across sessions.

        Commit on normal exit (including a denial that updated attempts). Roll back
        on exception. Protected DB mutations must run on this same transaction.
        """
        ...


class StepUp:
    def __init__(
        self,
        store: Store,
        verifier: Verifier,
        digest_key: bytes,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        if len(digest_key) < 32:
            raise ValueError("Step-up grant HMAC requires a dedicated random 32-byte key")
        self._store = store
        self._verifier = verifier
        self._digest_key = digest_key
        self._clock = clock

    def _digest(self, token: str) -> bytes:
        return hmac.digest(self._digest_key, b"winterfell/step-up/v1\0" + token.encode(), "sha256")

    def issue(self, binding: Binding, code: str) -> IssuedGrant | None:
        """Return a grant only after a new OTP; all denials look alike to clients."""
        with self._store.atomic(binding) as tx:
            now = self._clock()
            if not tx.authorized(binding, now):
                return None
            factor = tx.factor(binding.user_id)
            if not factor or not factor.sealed_payload:
                return None
            window_end = factor.attempt_window_end
            attempts = factor.failed_attempts
            if window_end is None or now >= window_end:
                window_end = now + ATTEMPT_WINDOW
                attempts = 0
            if attempts >= ATTEMPT_LIMIT:
                return None
            counter = None
            if re.fullmatch(r"[0-9]{6}", code):
                try:
                    counter = self._verifier.match_counter(binding.user_id, factor, code, now)
                except Exception:
                    # Adapters must monitor failures without recording code/seed data.
                    counter = None
            if (
                type(counter) is not int
                or counter < 0
                or (factor.last_counter is not None and counter <= factor.last_counter)
            ):
                tx.save_factor(
                    binding.user_id,
                    replace(factor, failed_attempts=attempts + 1, attempt_window_end=window_end),
                )
                return None
            tx.save_factor(binding.user_id, replace(
                factor, last_counter=counter, failed_attempts=0, attempt_window_end=None,
            ))
            token = secrets.token_urlsafe(32)
            expires_at = now + GRANT_TTL
            tx.insert_grant(self._digest(token), GrantRecord(binding, factor.version, expires_at))
            return IssuedGrant(token, expires_at)

    def consume(
        self, binding: Binding, token: str, effect: Callable[[Transaction], None]
    ) -> bool:
        """Consume and perform the exact DB mutation atomically. No external side effects."""
        if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
            return False
        digest = self._digest(token)
        with self._store.atomic(binding) as tx:
            now = self._clock()
            if not tx.authorized(binding, now):
                return False
            grant = tx.grant(digest)
            if not grant or grant.binding != binding or grant.expires_at <= now or grant.consumed:
                return False
            factor = tx.factor(binding.user_id)
            if not factor or not factor.sealed_payload or factor.version != grant.factor_version:
                return False
            tx.mark_consumed(digest)
            effect(tx)
            return True
