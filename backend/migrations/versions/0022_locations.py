"""Create private business branch and equipment inventory without booking changes."""
import sqlalchemy as sa
from alembic import op

revision = "0022_locations"
down_revision = "0021_appointment_waitlist"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "business_branches",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("name_key", sa.String(360), nullable=False),
        sa.Column("timezone", sa.String(128), nullable=False),
        sa.Column("active", sa.Boolean(), server_default="true", nullable=False),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("tenant_id", "id", name="uq_business_branch_tenant"),
        sa.UniqueConstraint("tenant_id", "name_key", name="uq_business_branch_name"),
        sa.CheckConstraint("length(trim(name)) > 0 AND length(trim(name_key)) > 0 AND length(trim(timezone)) > 0",
                           name="ck_business_branch_values"),
        sa.CheckConstraint("version > 0", name="ck_business_branch_version"),
    )
    op.create_table(
        "business_resources",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("branch_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("name_key", sa.String(360), nullable=False),
        sa.Column("kind", sa.String(60), nullable=False),
        sa.Column("active", sa.Boolean(), server_default="true", nullable=False),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["tenant_id", "branch_id"], ["business_branches.tenant_id", "business_branches.id"]),
        sa.UniqueConstraint("tenant_id", "branch_id", "name_key", name="uq_business_resource_name"),
        sa.CheckConstraint("length(trim(name)) > 0 AND length(trim(name_key)) > 0 AND length(trim(kind)) > 0",
                           name="ck_business_resource_values"),
        sa.CheckConstraint("version > 0", name="ck_business_resource_version"),
    )
    op.create_index("ix_business_resources_tenant_id", "business_resources", ["tenant_id", "id"])
    op.create_index("ix_business_resources_branch_id", "business_resources", ["tenant_id", "branch_id", "id"])


def downgrade() -> None:
    op.drop_table("business_resources")
    op.drop_table("business_branches")
