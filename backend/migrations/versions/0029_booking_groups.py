"""Store private booking receipts and member positions."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0029_booking_groups"
down_revision = "0028_appointment_check_in"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "schedule_booking_groups",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("customer_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("idempotency_key", sa.String(128), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("receipt", JSONB(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("tenant_id", "customer_id", "id", name="uq_booking_group_owner"),
        sa.UniqueConstraint("customer_id", "idempotency_key", name="uq_booking_group_request"),
    )
    op.create_index("ix_booking_group_customer_history", "schedule_booking_groups",
                    ["customer_id", "created_at", "id"])
    op.add_column("schedule_bookings", sa.Column("group_id", sa.Uuid()))
    op.add_column("schedule_bookings", sa.Column("group_position", sa.Integer()))
    op.create_foreign_key("fk_booking_group_owner", "schedule_bookings", "schedule_booking_groups",
                          ["tenant_id", "customer_id", "group_id"], ["tenant_id", "customer_id", "id"])
    op.create_check_constraint(
        "ck_booking_group_position", "schedule_bookings",
        "(group_id IS NULL AND group_position IS NULL) OR "
        "(group_id IS NOT NULL AND group_position IS NOT NULL AND group_position BETWEEN 0 AND 4 "
        "AND customer_id IS NOT NULL AND source = 'self')",
    )
    op.create_index("uq_booking_group_position", "schedule_bookings", ["group_id", "group_position"], unique=True,
                    postgresql_where=sa.text("group_id IS NOT NULL"))


def downgrade() -> None:
    op.drop_index("uq_booking_group_position", table_name="schedule_bookings")
    op.drop_constraint("ck_booking_group_position", "schedule_bookings", type_="check")
    op.drop_constraint("fk_booking_group_owner", "schedule_bookings", type_="foreignkey")
    op.drop_column("schedule_bookings", "group_position")
    op.drop_column("schedule_bookings", "group_id")
    op.drop_index("ix_booking_group_customer_history", table_name="schedule_booking_groups")
    op.drop_table("schedule_booking_groups")
