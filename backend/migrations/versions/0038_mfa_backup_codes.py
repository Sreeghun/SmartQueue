"""Store single-use privileged MFA backup-code digests without activating recovery."""

import sqlalchemy as sa
from alembic import op

revision = "0038_mfa_backup_codes"
down_revision = "0037_branch_travel"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "privileged_mfa_backup_codes",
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


def downgrade() -> None:
    op.drop_table("privileged_mfa_backup_codes")
