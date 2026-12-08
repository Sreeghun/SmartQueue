"""Internal test recovery proof bound to an existing identity challenge."""

import sqlalchemy as sa

from app.models import Base
from app.privileged_mfa_challenges import challenges

recovery_proofs = sa.Table(
    "privileged_mfa_recovery_proofs", challenges.metadata,
    sa.Column(
        "challenge_id", sa.Uuid(),
        sa.ForeignKey("privileged_mfa_challenges.id", ondelete="CASCADE"), primary_key=True,
    ),
    sa.Column("attempts", sa.SmallInteger(), nullable=False, server_default="0"),
    sa.Column("authorized_at", sa.DateTime(timezone=True)),
    sa.Column("factor_version", sa.Uuid()),
    sa.Column("confirm_attempts", sa.SmallInteger(), nullable=False, server_default="0"),
    sa.CheckConstraint("confirm_attempts BETWEEN 0 AND 5", name="ck_priv_mfa_confirm_attempts"),
    sa.Column("pending_version", sa.Uuid()),
    sa.Column("pending_payload", sa.LargeBinary()),
    sa.Column("pending_expires_at", sa.DateTime(timezone=True)),
    sa.CheckConstraint(
        "(pending_version IS NULL AND pending_payload IS NULL AND pending_expires_at IS NULL) OR "
        "(authorized_at IS NOT NULL AND pending_version IS NOT NULL AND pending_version <> factor_version "
        "AND pending_payload IS NOT NULL AND octet_length(pending_payload) BETWEEN 53 AND 84 "
        "AND substring(pending_payload FROM 1 FOR 3) = decode('574631', 'hex') "
        "AND pending_expires_at IS NOT NULL AND pending_expires_at > authorized_at "
        "AND pending_expires_at <= authorized_at + interval '2 minutes')",
        name="ck_priv_mfa_pending_replacement",
    ),
    sa.CheckConstraint("attempts BETWEEN 0 AND 5", name="ck_priv_mfa_recovery_attempts"),
    sa.CheckConstraint(
        "(authorized_at IS NULL) = (factor_version IS NULL)", name="ck_priv_mfa_recovery_state",
    ),
)

assert recovery_proofs.metadata is Base.metadata
