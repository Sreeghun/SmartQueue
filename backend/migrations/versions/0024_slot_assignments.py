"""Add optional branch and resource assignments without changing existing slots."""
import sqlalchemy as sa
from alembic import op

revision = "0024_slot_assignments"
down_revision = "0023_appointment_offers"
branch_labels = None
depends_on = None

TABLES = (("schedule_slots", "slot"), ("schedule_recurring_rules", "recurring"))


def upgrade() -> None:
    op.create_unique_constraint("uq_business_resource_assignment", "business_resources",
                                ["tenant_id", "branch_id", "id"])
    for table, prefix in TABLES:
        op.add_column(table, sa.Column("branch_id", sa.Uuid(), nullable=True))
        op.add_column(table, sa.Column("resource_id", sa.Uuid(), nullable=True))
        op.create_check_constraint(f"ck_{prefix}_resource_branch", table,
                                   "resource_id IS NULL OR branch_id IS NOT NULL")
        op.create_foreign_key(f"fk_{prefix}_branch", table, "business_branches",
                              ["tenant_id", "branch_id"], ["tenant_id", "id"])
        op.create_foreign_key(f"fk_{prefix}_resource", table, "business_resources",
                              ["tenant_id", "branch_id", "resource_id"], ["tenant_id", "branch_id", "id"])
    op.create_index("ix_slot_resource_start", "schedule_slots", ["tenant_id", "resource_id", "starts_at"],
                    postgresql_where=sa.text("resource_id IS NOT NULL"))


def downgrade() -> None:
    op.drop_index("ix_slot_resource_start", table_name="schedule_slots")
    for table, prefix in reversed(TABLES):
        op.drop_constraint(f"fk_{prefix}_resource", table, type_="foreignkey")
        op.drop_constraint(f"fk_{prefix}_branch", table, type_="foreignkey")
        op.drop_constraint(f"ck_{prefix}_resource_branch", table, type_="check")
        op.drop_column(table, "resource_id")
        op.drop_column(table, "branch_id")
    op.drop_constraint("uq_business_resource_assignment", "business_resources", type_="unique")
