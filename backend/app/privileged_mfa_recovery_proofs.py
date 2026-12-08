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
    sa.CheckConstraint("attempts BETWEEN 0 AND 5", name="ck_priv_mfa_recovery_attempts"),
    sa.CheckConstraint(
        "(authorized_at IS NULL) = (factor_version IS NULL)", name="ck_priv_mfa_recovery_state",
    ),
)

assert recovery_proofs.metadata is Base.metadata
