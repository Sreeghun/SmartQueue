"""Opt-in integration tests; only the dedicated local MFA cluster is accepted."""

from __future__ import annotations

import base64
import os
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pyotp
import pytest
import sqlalchemy as sa
from sqlalchemy.engine import Engine

from app.models import AccessSession, Membership, Tenant, User, WorkspaceAudit
from app.privileged_mfa_adapter import SealedSeeds, TotpVerifier
from app.privileged_mfa_store import PostgreSQLStepUpStore, PostgreSQLStepUpTransaction, factors, grants
from app.privileged_step_up import Action, Binding, StepUp, Transaction

_SYNTHETIC_SEED = b"12345678901234567890"


class Setup:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine
        self.now = datetime.now(UTC)
        self.user, self.version = uuid4(), uuid4()
        self.tenant_a, self.tenant_b = uuid4(), uuid4()
        self.session_a, self.session_b = uuid4(), uuid4()
        self.binding = Binding(self.user, self.session_a, self.tenant_a, Action.MANAGE_STAFF, "a" * 64)
        self.other = replace(self.binding, session_id=self.session_b, tenant_id=self.tenant_b)
        self.vault = SealedSeeds("synthetic", {"synthetic": b"s" * 32})
        self.service = StepUp(
            PostgreSQLStepUpStore(engine), TotpVerifier(self.vault), b"k" * 32, lambda: self.now
        )
        totp = pyotp.TOTP(base64.b32encode(_SYNTHETIC_SEED).decode())
        self.code = totp.at(self.now)
        with engine.begin() as conn:
            conn.execute(sa.insert(User).values(
                id=self.user, identity_digest=self.user.hex * 2, verified_at=self.now,
            ))
            conn.execute(sa.insert(Tenant), [
                {"id": tenant, "name": "MFA fixture", "slug": tenant.hex,
                 "category": "test", "timezone": "UTC"}
                for tenant in (self.tenant_a, self.tenant_b)
            ])
            conn.execute(sa.insert(Membership), [
                {"tenant_id": tenant, "user_id": self.user, "role": "owner"}
                for tenant in (self.tenant_a, self.tenant_b)
            ])
            conn.execute(sa.insert(AccessSession), [
                {"id": session, "user_id": self.user, "token_digest": session.hex * 2,
                 "expires_at": self.now + timedelta(minutes=10)}
                for session in (self.session_a, self.session_b)
            ])
            conn.execute(sa.insert(factors).values(
                user_id=self.user, version=self.version,
                sealed_payload=self.vault.seal(self.user, self.version, _SYNTHETIC_SEED),
            ))

    def effect(self, tx: Transaction) -> None:
        assert isinstance(tx, PostgreSQLStepUpTransaction)
        # A synthetic business mutation on the very same DB transaction.
        connection, binding = tx.effect_context()
        connection.execute(sa.insert(WorkspaceAudit).values(
            id=uuid4(), tenant_id=binding.tenant_id, actor_id=binding.user_id, subject_id=binding.tenant_id,
            action="mfa_test_effect", detail={},
        ))

    def count(self, action: str) -> int:
        with self.engine.connect() as conn:
            return int(conn.scalar(sa.select(sa.func.count()).select_from(WorkspaceAudit).where(
                WorkspaceAudit.actor_id == self.user, WorkspaceAudit.action == action,
            )) or 0)


@pytest.fixture
def setup() -> Iterator[Setup]:
    url = os.getenv("MFA_TEST_DATABASE_URL")
    if url is None:
        pytest.skip("Requires the dedicated local MFA PostgreSQL cluster")
    parsed = sa.engine.make_url(url)
    assert parsed.drivername == "postgresql+psycopg"
    assert parsed.host == "127.0.0.1" and parsed.port == 55463 and not parsed.query
    assert parsed.database == "winterfell_privileged_mfa_test"
    engine = sa.create_engine(parsed, hide_parameters=True, pool_size=8)
    try:
        yield Setup(engine)
    finally:
        engine.dispose()


def test_only_one_otp_across_tenants_and_one_concurrent_effect(setup: Setup) -> None:
    s = setup
    with ThreadPoolExecutor(max_workers=8) as pool:
        races = list(pool.map(lambda b: s.service.issue(b, s.code), [s.binding, s.other] * 4))
        winner, = (i for i, grant in enumerate(races) if grant is not None)
        assert s.service.issue(s.binding, s.code) is None
        binding = s.binding if winner % 2 == 0 else s.other
        issued = races[winner]
        assert issued is not None
        results = list(pool.map(
            lambda _: s.service.consume(binding, issued.token, s.effect), range(8)
        ))
    assert results.count(True) == 1
    assert s.count("mfa_test_effect") == 1
    with s.engine.connect() as conn:
        audits = conn.execute(sa.select(WorkspaceAudit.tenant_id, WorkspaceAudit.detail).where(
            WorkspaceAudit.actor_id == s.user, WorkspaceAudit.action == "privileged_step_up_used",
        )).all()
        assert audits == [(binding.tenant_id, {"privileged_action": "manage_staff"})]
        raw = conn.scalar(sa.select(grants.c.digest).where(grants.c.user_id == s.user))
        assert raw and len(raw) == 32 and raw != issued.token.encode()


def test_tenant_action_session_mutation_scope_and_role_revocation(setup: Setup) -> None:
    s = setup
    issued = s.service.issue(s.binding, s.code)
    assert issued
    for wrong in [
        replace(s.binding, tenant_id=s.tenant_b), replace(s.binding, session_id=s.session_b),
        replace(s.binding, action=Action.MANAGE_MFA), replace(s.binding, mutation_digest="b" * 64),
    ]:
        assert not s.service.consume(wrong, issued.token, s.effect)
    with s.engine.begin() as conn:
        conn.execute(sa.update(Membership).where(
            Membership.user_id == s.user, Membership.tenant_id == s.tenant_a,
        ).values(role="manager"))
    assert not s.service.consume(s.binding, issued.token, s.effect)
    assert not s.count("mfa_test_effect")


def test_session_deletion_invalidates_outstanding_grant(setup: Setup) -> None:
    s = setup
    issued = s.service.issue(s.binding, s.code)
    assert issued
    with s.engine.begin() as conn:
        conn.execute(sa.delete(AccessSession).where(AccessSession.id == s.session_a))
        assert conn.scalar(sa.select(grants.c.digest).where(grants.c.user_id == s.user)) is None
    assert not s.service.consume(s.binding, issued.token, s.effect)
    assert not s.count("mfa_test_effect")


@pytest.mark.parametrize(("offset", "eligible"), [
    (timedelta(microseconds=-1), True),
    (timedelta(0), False),
    (timedelta(microseconds=1), False),
], ids=["just-before-expiry", "at-expiry", "after-expiry"])
def test_grant_expiry_boundary_requires_fresh_proof(
    setup: Setup, offset: timedelta, eligible: bool,
) -> None:
    s = setup
    original = s.service.issue(s.binding, s.code)
    assert original is not None

    s.now = original.expires_at + offset
    assert s.service.consume(s.binding, original.token, s.effect) is eligible
    assert s.count("mfa_test_effect") == s.count("privileged_step_up_used") == int(eligible)
    if eligible:
        assert not s.service.consume(s.binding, original.token, s.effect)
        assert s.count("mfa_test_effect") == s.count("privileged_step_up_used") == 1
        return

    totp = pyotp.TOTP(base64.b32encode(_SYNTHETIC_SEED).decode())
    renewed = s.service.issue(s.binding, totp.at(s.now))
    assert renewed is not None and renewed.expires_at > original.expires_at
    assert not s.service.consume(s.binding, original.token, s.effect)
    assert s.service.consume(s.binding, renewed.token, s.effect)
    assert not s.service.consume(s.binding, renewed.token, s.effect)
    assert s.count("mfa_test_effect") == s.count("privileged_step_up_used") == 1


def test_failed_attempts_persist_across_tenants(setup: Setup) -> None:
    s = setup
    bad = next(code for code in ("000000", "111111", "222222") if code not in {
        s.code, pyotp.TOTP(base64.b32encode(_SYNTHETIC_SEED).decode()).at(
            s.now - timedelta(seconds=30)
        )
    })
    for _ in range(5):
        assert s.service.issue(s.binding, bad) is None
    assert s.service.issue(s.other, s.code) is None
    with s.engine.connect() as conn:
        assert conn.scalar(sa.select(factors.c.failed_attempts).where(
            factors.c.user_id == s.user,
        )) == 5


def test_failed_effect_rolls_back_audit_and_grant(setup: Setup) -> None:
    s = setup
    issued = s.service.issue(s.binding, s.code)
    assert issued

    def fail(tx: Transaction) -> None:
        s.effect(tx)
        raise RuntimeError("synthetic effect failed")

    with pytest.raises(RuntimeError, match="synthetic effect failed"):
        s.service.consume(s.binding, issued.token, fail)
    assert s.count("mfa_test_effect") == s.count("privileged_step_up_used") == 0
    assert s.service.consume(s.binding, issued.token, s.effect)
    assert s.count("mfa_test_effect") == s.count("privileged_step_up_used") == 1


def test_factor_state_cannot_persist_raw_seed(setup: Setup) -> None:
    s = setup
    with pytest.raises(sa.exc.IntegrityError, match="ck_priv_mfa_sealed_envelope"):
        with s.engine.begin() as conn:
            conn.execute(sa.update(factors).where(factors.c.user_id == s.user).values(
                sealed_payload=_SYNTHETIC_SEED,
            ))


def test_key_rotation_preserves_factor_and_existing_grant(setup: Setup) -> None:
    s = setup
    issued = s.service.issue(s.binding, s.code)
    assert issued is not None
    rotating = SealedSeeds("replacement", {"synthetic": b"s" * 32, "replacement": b"r" * 32})
    new_vault = SealedSeeds("replacement", {"replacement": b"r" * 32})
    rotated = StepUp(
        PostgreSQLStepUpStore(s.engine), TotpVerifier(new_vault), b"k" * 32, lambda: s.now
    )
    scoped_factor = sa.select(factors).where(factors.c.user_id == s.user)
    with s.engine.begin() as conn:
        before = conn.execute(scoped_factor.with_for_update()).mappings().one()
        assert before["last_counter"] is not None
        envelope = rotating.rewrap(s.user, before["version"], before["sealed_payload"])
        conn.execute(sa.update(factors).where(
            factors.c.user_id == s.user, factors.c.version == s.version,
        ).values(sealed_payload=envelope))

    with s.engine.connect() as conn:
        after = conn.execute(scoped_factor).mappings().one()
    assert dict(after) == dict(before) | {"sealed_payload": envelope}
    assert envelope != before["sealed_payload"]
    assert rotated.consume(s.binding, issued.token, s.effect)
    assert s.count("mfa_test_effect") == 1

    s.now += timedelta(seconds=60)
    fresh = pyotp.TOTP(base64.b32encode(_SYNTHETIC_SEED).decode()).at(s.now)
    later_grant = rotated.issue(s.other, fresh)
    assert later_grant is not None
    with s.engine.connect() as conn:
        final = conn.execute(scoped_factor).mappings().one()
    assert final["last_counter"] > before["last_counter"]
    assert final["version"] == s.version and final["sealed_payload"] == envelope
