"""Create tenant-scoped business services."""

import sqlalchemy as sa
from alembic import op

revision = "0002_services"
down_revision = "0001_tenant_auth"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "services",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("duration_min", sa.Integer(), nullable=False),
        sa.Column("capacity", sa.Integer(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default="true"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("duration_min >= 1", name="ck_services_duration"),
        sa.CheckConstraint("capacity >= 1", name="ck_services_capacity"),
        sa.CheckConstraint("length(trim(name)) > 0", name="ck_services_name"),
    )
    op.create_index("ix_services_tenant_id_id", "services", ["tenant_id", "id"])


def downgrade() -> None:
    op.drop_table("services")
