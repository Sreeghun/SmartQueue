"""Tenant-configured walk-in rejoin window and new missed-call timestamps."""

import sqlalchemy as sa
from alembic import op

revision = "0047_walk_in_rejoin_policy"
down_revision = "0046_test_business_evidence"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("live_queue_tokens", sa.Column("skipped_at", sa.DateTime(timezone=True), nullable=True))
    op.create_table(
        "walk_in_rejoin_policies",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("window_minutes", sa.Integer(), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.CheckConstraint("window_minutes IS NULL OR window_minutes = 0 OR window_minutes BETWEEN 5 AND 120",
                           name="ck_walk_in_rejoin_window"),
        sa.CheckConstraint("version >= 1", name="ck_walk_in_rejoin_version"),
    )


def downgrade() -> None:
    op.drop_table("walk_in_rejoin_policies")
    op.drop_column("live_queue_tokens", "skipped_at")
