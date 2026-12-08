"""Store a pending encrypted test authenticator, without activating it."""

import sqlalchemy as sa
from alembic import op

revision = "0040_mfa_replacement_setup"
down_revision = "0039_mfa_recovery_proofs"
branch_labels = None
depends_on = None

TABLE = "privileged_mfa_recovery_proofs"
CONSTRAINT = "ck_priv_mfa_pending_replacement"


def upgrade() -> None:
    op.add_column(TABLE, sa.Column("pending_version", sa.Uuid()))
    op.add_column(TABLE, sa.Column("pending_payload", sa.LargeBinary()))
    op.add_column(TABLE, sa.Column("pending_expires_at", sa.DateTime(timezone=True)))
    op.create_check_constraint(
        CONSTRAINT, TABLE,
        "(pending_version IS NULL AND pending_payload IS NULL AND pending_expires_at IS NULL) OR "
        "(authorized_at IS NOT NULL AND pending_version IS NOT NULL AND pending_version <> factor_version "
        "AND pending_payload IS NOT NULL AND octet_length(pending_payload) BETWEEN 53 AND 84 "
        "AND substring(pending_payload FROM 1 FOR 3) = decode('574631', 'hex') "
        "AND pending_expires_at IS NOT NULL AND pending_expires_at > authorized_at "
        "AND pending_expires_at <= authorized_at + interval '2 minutes')",
    )


def downgrade() -> None:
    op.drop_constraint(CONSTRAINT, TABLE, type_="check")
    for column in ("pending_expires_at", "pending_payload", "pending_version"):
        op.drop_column(TABLE, column)
