"""Bounded, per-session automatic walk-in policy."""
import sqlalchemy as sa
from alembic import op

revision = "0060_auto_walk_in_policy"
down_revision = "0059_disruption_booking_block"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "auto_walk_in_policies",
        sa.Column("tenant_id", sa.Uuid(), primary_key=True),
        sa.Column("session_id", sa.Uuid(), primary_key=True),
        sa.Column("professional_id", sa.Uuid(), nullable=False),
        sa.Column("branch_id", sa.Uuid()),
        sa.Column("resource_id", sa.Uuid()),
        sa.Column("window_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("window_end", sa.DateTime(timezone=True), nullable=False),
        sa.Column("buffer_min", sa.Integer(), nullable=False),
        sa.Column("budget", sa.Integer(), nullable=False),
        sa.Column("used", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("approved_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(["tenant_id", "session_id"], ["live_queue_sessions.tenant_id", "live_queue_sessions.id"],
                                name="fk_auto_walk_in_session"),
        sa.ForeignKeyConstraint(["tenant_id", "professional_id"],
                                ["schedule_professionals.tenant_id", "schedule_professionals.id"],
                                name="fk_auto_walk_in_professional"),
        sa.ForeignKeyConstraint(["tenant_id", "branch_id"], ["business_branches.tenant_id", "business_branches.id"],
                                name="fk_auto_walk_in_branch"),
        sa.ForeignKeyConstraint(["tenant_id", "branch_id", "resource_id"],
                                ["business_resources.tenant_id", "business_resources.branch_id",
                                 "business_resources.id"], name="fk_auto_walk_in_resource"),
        sa.CheckConstraint("resource_id IS NULL OR branch_id IS NOT NULL", name="ck_auto_walk_in_assignment"),
        sa.CheckConstraint("window_end > window_start AND window_end - window_start <= interval '8 hours'",
                           name="ck_auto_walk_in_window"),
        sa.CheckConstraint("budget BETWEEN 1 AND 4 AND used BETWEEN 0 AND budget AND buffer_min BETWEEN 0 AND 120",
                           name="ck_auto_walk_in_budget"),
        sa.CheckConstraint("version > 0", name="ck_auto_walk_in_version"),
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM auto_walk_in_policies)")):
        raise RuntimeError("Cannot discard configured automatic walk-in policies.")
    op.drop_table("auto_walk_in_policies")
