"""Internal PostgreSQL storage for protected, single-use MFA backup-code digests."""

from collections.abc import Sequence
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from app.models import Base
from app.privileged_mfa_backup_codes import BATCH_SIZE
from app.privileged_mfa_store import factors

backup_codes = sa.Table(
    "privileged_mfa_backup_codes", Base.metadata,
    sa.Column(
        "user_id", sa.Uuid(), sa.ForeignKey("privileged_mfa_factors.user_id", ondelete="CASCADE"),
        primary_key=True,
    ),
    sa.Column("digest", sa.LargeBinary(), primary_key=True),
    sa.Column("factor_version", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("clock_timestamp()"), nullable=False),
    sa.Column("used_at", sa.DateTime(timezone=True)),
    sa.CheckConstraint("octet_length(digest) = 32", name="ck_priv_mfa_backup_digest"),
    sa.CheckConstraint("used_at >= created_at", name="ck_priv_mfa_backup_used_at"),
)


def _lock_active_version(connection: Connection, user_id: UUID, version: UUID) -> bool:
    if (
        connection.dialect.name != "postgresql" or connection.dialect.driver != "psycopg"
        or not connection.engine.hide_parameters or not connection.in_transaction()
        or getattr(connection.connection.driver_connection, "autocommit", True)
        or connection.get_isolation_level() != "READ COMMITTED"
    ):
        raise ValueError("Backup codes require a READ COMMITTED PostgreSQL transaction with hidden parameters")
    return connection.scalar(sa.select(factors.c.user_id).where(
        factors.c.user_id == user_id, factors.c.version == version,
        factors.c.disabled_at.is_(None),
    ).with_for_update()) is not None


def _valid_digest(digest: bytes) -> bool:
    return isinstance(digest, bytes) and len(digest) == 32


def replace_batch(
    connection: Connection, user_id: UUID, version: UUID, digests: Sequence[bytes],
) -> bool:
    """After fresh identity and factor proof, replace the account's batch. Do not commit here."""
    batch = tuple(digests)
    if len(batch) != BATCH_SIZE or not all(map(_valid_digest, batch)) or len(set(batch)) != BATCH_SIZE:
        raise ValueError("Expected one complete unique backup-code batch")
    if not _lock_active_version(connection, user_id, version):
        return False
    if connection.scalar(sa.select(backup_codes.c.user_id).where(
        backup_codes.c.user_id == user_id, backup_codes.c.digest.in_(batch),
    ).limit(1)) is not None:
        raise ValueError("Replacement backup codes must be freshly generated")
    connection.execute(sa.delete(backup_codes).where(backup_codes.c.user_id == user_id))
    connection.execute(sa.insert(backup_codes), [
        {"user_id": user_id, "factor_version": version, "digest": digest} for digest in batch
    ])
    return True


def consume_code(connection: Connection, user_id: UUID, version: UUID, digest: bytes) -> bool:
    """After independent identity proof, consume once inside the recovery transaction."""
    if not _valid_digest(digest) or not _lock_active_version(connection, user_id, version):
        return False
    consumed = sa.update(backup_codes).where(
        backup_codes.c.user_id == user_id, backup_codes.c.factor_version == version,
        backup_codes.c.digest == digest, backup_codes.c.used_at.is_(None),
    ).values(used_at=sa.func.clock_timestamp()).returning(backup_codes.c.user_id)
    return connection.scalar(consumed) is not None
