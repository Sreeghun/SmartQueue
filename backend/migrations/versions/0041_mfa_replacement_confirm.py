"""Bound new-authenticator confirmation attempts for test recovery."""

import sqlalchemy as sa
from alembic import op

revision = "0041_mfa_replacement_confirm"
down_revision = "0040_mfa_replacement_setup"
branch_labels = None
depends_on = None

TABLE = "privileged_mfa_recovery_proofs"


def upgrade() -> None:
    op.add_column(TABLE, sa.Column("confirm_attempts", sa.SmallInteger(), nullable=False, server_default="0"))
    op.create_check_constraint("ck_priv_mfa_confirm_attempts", TABLE, "confirm_attempts BETWEEN 0 AND 5")


def downgrade() -> None:
    op.drop_constraint("ck_priv_mfa_confirm_attempts", TABLE, type_="check")
    op.drop_column(TABLE, "confirm_attempts")
