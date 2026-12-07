"""Store bounded recurring professional availability rules."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0008_recurring_availability"
down_revision = "0007_schedule_call_receipts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "schedule_recurring_rules",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("professional_id", sa.Uuid(), nullable=False),
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("stopped_by", sa.Uuid(), sa.ForeignKey("users.id")),
        sa.Column("stopped_at", sa.DateTime(timezone=True)),
        sa.Column("policy", JSONB, nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default="true"),
        sa.Column("next_refresh_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("existing", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("conflicts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("skipped_days", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("tenant_id", "professional_id", name="uq_recurring_professional"),
        sa.ForeignKeyConstraint(["tenant_id", "professional_id"],
                                ["schedule_professionals.tenant_id", "schedule_professionals.id"]),
        sa.ForeignKeyConstraint(["tenant_id", "service_id"], ["services.tenant_id", "services.id"]),
    )
    op.create_index("ix_recurring_due", "schedule_recurring_rules", ["active", "next_refresh_at"])


def downgrade() -> None:
    op.drop_table("schedule_recurring_rules")
