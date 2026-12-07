"""Add tenant-scoped dates that close new appointment availability."""
import sqlalchemy as sa
from alembic import op

revision = "0025_appointment_closures"
down_revision = "0024_slot_assignments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "appointment_closures",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), primary_key=True),
        sa.Column("day", sa.Date(), primary_key=True),
    )


def downgrade() -> None:
    op.drop_table("appointment_closures")
