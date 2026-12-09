"""PostgreSQL-only privileged MFA persistence; not wired to request handlers."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from uuid import UUID, uuid4

import sqlalchemy as sa
from sqlalchemy.engine import Connection, Engine, Row

from app.models import AccessSession, Base, Membership, Tenant, WorkspaceAudit
from app.privileged_step_up import Action, Binding, FactorState, GrantRecord, Transaction

factors = sa.Table(
    "privileged_mfa_factors", Base.metadata,
    sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    sa.Column("version", sa.Uuid(), nullable=False),
    sa.Column("sealed_payload", sa.LargeBinary(), nullable=False),
    sa.Column("last_counter", sa.BigInteger()),
    sa.Column("failed_attempts", sa.SmallInteger(), server_default="0", nullable=False),
    sa.Column("attempt_window_end", sa.DateTime(timezone=True)),
    sa.Column("disabled_at", sa.DateTime(timezone=True)),
    sa.CheckConstraint(
        "octet_length(sealed_payload) BETWEEN 53 AND 84 "
        "AND substring(sealed_payload FROM 1 FOR 3) = decode('574631', 'hex')",
        name="ck_priv_mfa_sealed_envelope",
    ),
    sa.CheckConstraint("last_counter >= 0", name="ck_priv_mfa_counter"),
    sa.CheckConstraint(
        "failed_attempts BETWEEN 0 AND 5 AND (failed_attempts = 0) = (attempt_window_end IS NULL)",
        name="ck_priv_mfa_attempt_window",
    ),
)

grants = sa.Table(
    "privileged_mfa_grants", Base.metadata,
    sa.Column("digest", sa.LargeBinary(), primary_key=True),
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("tenant_id", sa.Uuid(), nullable=False),
    sa.Column(
        "session_id", sa.Uuid(), sa.ForeignKey("access_sessions.id", ondelete="CASCADE"),
        nullable=False,
    ),
    sa.Column("action", sa.String(24), nullable=False),
    sa.Column("mutation_digest", sa.String(64), nullable=False),
    sa.Column("factor_version", sa.Uuid(), nullable=False),
    sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    sa.Column("consumed", sa.Boolean(), server_default=sa.false(), nullable=False),
    sa.ForeignKeyConstraint(
        ["tenant_id", "user_id"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"],
        ondelete="CASCADE", name="fk_priv_mfa_grant_membership",
    ),
    sa.CheckConstraint("octet_length(digest) = 32", name="ck_priv_mfa_grant_digest"),
    sa.CheckConstraint("mutation_digest ~ '^[0-9a-f]{64}$'", name="ck_priv_mfa_mutation_digest"),
    sa.CheckConstraint(
        "action IN ('manage_staff', 'manage_verification', 'manage_mfa')",
        name="ck_priv_mfa_grant_action",
    ),
    sa.Index("ix_priv_mfa_grant_session", "session_id"),
    sa.Index("ix_priv_mfa_grant_expiry", "user_id", "expires_at"),
    sa.Index("ix_priv_mfa_grant_member", "tenant_id", "user_id"),
)

# Reserved internal actions are conservatively owner-only. Gate/role expansion needs review.
_OWNER_ACTIONS = frozenset({Action.MANAGE_STAFF, Action.MANAGE_VERIFICATION, Action.MANAGE_MFA})


class PostgreSQLStepUpStore:
    def __init__(self, engine: Engine, *, exclusive_tenant: bool = False) -> None:
        if engine.dialect.name != "postgresql" or not engine.hide_parameters:
            raise ValueError("Privileged MFA needs PostgreSQL with parameter hiding enabled")
        self._engine = engine
        self._exclusive_tenant = exclusive_tenant

    @contextmanager
    def atomic(self, binding: Binding) -> Iterator[Transaction]:
        with self._engine.begin() as connection:
            tx = PostgreSQLStepUpTransaction(connection, binding)
            tx.lock_authorization(exclusive_tenant=self._exclusive_tenant)
            yield tx


class PostgreSQLStepUpTransaction:
    """Trusted internal transaction; no method may be exposed as an endpoint directly."""

    def __init__(self, connection: Connection, binding: Binding) -> None:
        self._connection = connection
        self._binding = binding
        self._session_expiry: datetime | None = None
        self._factor: Row[tuple[UUID, bytes, int | None, int, datetime | None]] | None = None
        self._authorized = False
        self._effect_ready = False

    def lock_authorization(self, *, exclusive_tenant: bool = False) -> None:
        # FOR SHARE blocks suspension, membership modification, and session deletion.
        # The account-factor UPDATE lock serializes checks across tenants and sessions.
        scope = self._binding
        if scope.action not in _OWNER_ACTIONS:
            return
        tenant_id = self._connection.scalar(sa.select(Tenant.id).where(
            Tenant.id == scope.tenant_id, Tenant.status == "active",
        ).with_for_update(read=not exclusive_tenant))
        if tenant_id is None:
            return
        role = self._connection.scalar(sa.select(Membership.role).where(
            Membership.tenant_id == scope.tenant_id, Membership.user_id == scope.user_id,
            Membership.status == "active",
        ).with_for_update(read=True))
        if role != "owner":
            return
        self._session_expiry = self._connection.scalar(sa.select(AccessSession.expires_at).where(
            AccessSession.id == scope.session_id, AccessSession.user_id == scope.user_id,
            AccessSession.expires_at > sa.func.clock_timestamp(),
        ).with_for_update(read=True))
        if self._session_expiry is None:
            return
        self._factor = self._connection.execute(sa.select(
            factors.c.version, factors.c.sealed_payload, factors.c.last_counter,
            factors.c.failed_attempts, factors.c.attempt_window_end,
        ).where(
            factors.c.user_id == scope.user_id, factors.c.disabled_at.is_(None),
        ).with_for_update()).one_or_none()

    def authorized(self, binding: Binding, now: datetime) -> bool:
        self._authorized = (
            binding == self._binding and self._session_expiry is not None
            and self._session_expiry > now
            and bool(self._connection.scalar(sa.select(
                sa.func.clock_timestamp() < self._session_expiry
            )))
        )
        return self._authorized

    def _assert_scope(self, user_id: UUID) -> None:
        if not self._authorized or user_id != self._binding.user_id:
            raise RuntimeError("Privileged MFA transaction scope mismatch")

    def factor(self, user_id: UUID) -> FactorState | None:
        self._assert_scope(user_id)
        if self._factor is None:
            return None
        version, payload, counter, attempts, window_end = self._factor
        return FactorState(version, payload, counter, attempts, window_end)

    def save_factor(self, user_id: UUID, factor: FactorState) -> None:
        self._assert_scope(user_id)
        if self._factor is None or self._factor.version != factor.version:
            raise RuntimeError("Privileged MFA factor version mismatch")
        changed = self._connection.execute(sa.update(factors).where(
            factors.c.user_id == user_id, factors.c.version == factor.version,
            factors.c.disabled_at.is_(None),
        ).values(
            last_counter=factor.last_counter, failed_attempts=factor.failed_attempts,
            attempt_window_end=factor.attempt_window_end,
        ).returning(factors.c.user_id)).scalar_one_or_none()
        if changed is None:
            raise RuntimeError("Privileged MFA factor changed unexpectedly")

    def _grant_scope(self, digest: bytes) -> sa.ColumnElement[bool]:
        b = self._binding
        self._assert_scope(b.user_id)
        return sa.and_(
            grants.c.digest == digest, grants.c.user_id == b.user_id,
            grants.c.tenant_id == b.tenant_id, grants.c.session_id == b.session_id,
            grants.c.action == b.action.value, grants.c.mutation_digest == b.mutation_digest,
        )

    def grant(self, digest: bytes) -> GrantRecord | None:
        row = self._connection.execute(sa.select(
            grants.c.factor_version, grants.c.expires_at, grants.c.consumed,
        ).where(self._grant_scope(digest))).one_or_none()
        return None if row is None else GrantRecord(self._binding, *row)

    def insert_grant(self, digest: bytes, grant: GrantRecord) -> None:
        b = self._binding
        self._assert_scope(b.user_id)
        if grant.binding != b or grant.consumed or self._factor is None:
            raise RuntimeError("Privileged MFA grant scope mismatch")
        if grant.factor_version != self._factor.version:
            raise RuntimeError("Privileged MFA grant factor mismatch")
        self._connection.execute(sa.delete(grants).where(
            grants.c.user_id == b.user_id, grants.c.expires_at <= sa.func.clock_timestamp(),
        ))
        self._connection.execute(sa.insert(grants).values(
            digest=digest, user_id=b.user_id, tenant_id=b.tenant_id, session_id=b.session_id,
            action=b.action.value, mutation_digest=b.mutation_digest,
            factor_version=grant.factor_version, expires_at=grant.expires_at,
        ))

    def mark_consumed(self, digest: bytes) -> None:
        used = self._connection.execute(sa.update(grants).where(
            self._grant_scope(digest), grants.c.consumed.is_(False),
        ).values(consumed=True).returning(grants.c.digest)).scalar_one_or_none()
        if used is None:
            raise RuntimeError("Privileged MFA grant changed unexpectedly")
        b = self._binding
        self._connection.execute(sa.insert(WorkspaceAudit).values(
            id=uuid4(), tenant_id=b.tenant_id, actor_id=b.user_id,
            action="privileged_step_up_used", subject_id=b.tenant_id,
            detail={"privileged_action": b.action.value},
        ))
        self._effect_ready = True

    def effect_context(self) -> tuple[Connection, Binding]:
        """Access only for the server callback for the exact grant-bound mutation."""
        if not self._effect_ready:
            raise RuntimeError("Privileged MFA effect requires grant consumption")
        return self._connection, self._binding
