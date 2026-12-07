"""Store private customer requests for appointment waitlists."""
import sqlalchemy as sa
from alembic import op

revision = "0021_appointment_waitlist"
down_revision = "0020_service_modes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "appointment_waitlist",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("customer_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="waiting"),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("cancelled_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["tenant_id", "service_id"], ["services.tenant_id", "services.id"]),
        sa.CheckConstraint("status IN ('waiting', 'cancelled')", name="ck_appointment_waitlist_status"),
        sa.CheckConstraint("version > 0", name="ck_appointment_waitlist_version"),
        sa.CheckConstraint("(status = 'cancelled') = (cancelled_at IS NOT NULL)",
                           name="ck_appointment_waitlist_cancelled"),
    )
    op.create_index("uq_appointment_waitlist_active", "appointment_waitlist", ["customer_id", "service_id", "day"],
                    unique=True, postgresql_where=sa.text("status = 'waiting'"))
    op.create_index("ix_appointment_waitlist_customer", "appointment_waitlist", ["customer_id", "created_at", "id"])
    op.create_index("ix_appointment_waitlist_service_day", "appointment_waitlist",
                    ["tenant_id", "service_id", "day", "status", "created_at", "id"])


def downgrade() -> None:
    op.drop_table("appointment_waitlist")
