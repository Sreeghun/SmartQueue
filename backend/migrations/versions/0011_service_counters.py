"""Store tenant-scoped service counters and existing staff assignments."""
import sqlalchemy as sa
from alembic import op

revision = "0011_service_counters"
down_revision = "0010_business_discovery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "service_counters",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(60), nullable=False),
        sa.Column("name_key", sa.String(180), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("tenant_id", "id", name="uq_counter_tenant_id"),
        sa.UniqueConstraint("tenant_id", "name_key", name="uq_counter_tenant_name"),
        sa.CheckConstraint("length(trim(name)) > 0", name="ck_counter_name"),
        sa.ForeignKeyConstraint(["tenant_id", "service_id"], ["services.tenant_id", "services.id"]),
    )
    op.create_table(
        "counter_assignments",
        sa.Column("tenant_id", sa.Uuid(), primary_key=True),
        sa.Column("counter_id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["tenant_id", "counter_id"], ["service_counters.tenant_id", "service_counters.id"]),
        sa.ForeignKeyConstraint(["tenant_id", "user_id"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"]),
    )
    op.create_index("ix_counter_assignments_tenant_staff", "counter_assignments", ["tenant_id", "user_id"])


def downgrade() -> None:
    op.drop_table("counter_assignments")
    op.drop_table("service_counters")
