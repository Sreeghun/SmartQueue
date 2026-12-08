"""Store opt-in directed travel configuration with tenant and branch version constraints."""
import sqlalchemy as sa
from alembic import op

revision = "0037_branch_travel"
down_revision = "0036_media_cover"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "business_branch_travel",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), primary_key=True),
        sa.Column("origin_branch_id", sa.Uuid(), primary_key=True),
        sa.Column("destination_branch_id", sa.Uuid(), primary_key=True),
        sa.Column("minutes", sa.Integer(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("origin_branch_version", sa.Integer(), nullable=False),
        sa.Column("destination_branch_version", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["tenant_id", "origin_branch_id"], ["business_branches.tenant_id", "business_branches.id"],
            name="fk_branch_travel_origin",
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id", "destination_branch_id"], ["business_branches.tenant_id", "business_branches.id"],
            name="fk_branch_travel_destination",
        ),
        sa.CheckConstraint("origin_branch_id <> destination_branch_id", name="ck_branch_travel_distinct"),
        sa.CheckConstraint("minutes >= 0 AND minutes <= 1440", name="ck_branch_travel_minutes"),
        sa.CheckConstraint(
            "version > 0 AND origin_branch_version > 0 AND destination_branch_version > 0",
            name="ck_branch_travel_versions",
        ),
    )
    op.create_index("ix_branch_travel_destination", "business_branch_travel",
                    ["tenant_id", "destination_branch_id"])


def downgrade() -> None:
    op.drop_table("business_branch_travel")
