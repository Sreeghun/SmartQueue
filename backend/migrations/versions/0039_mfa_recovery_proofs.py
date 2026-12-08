"""Record test-only replacement authorization without granting session permissions."""

import sqlalchemy as sa
from alembic import op

revision = "0039_mfa_recovery_proofs"
down_revision = "0038_mfa_backup_codes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "privileged_mfa_recovery_proofs",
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


def downgrade() -> None:
    op.drop_table("privileged_mfa_recovery_proofs")
