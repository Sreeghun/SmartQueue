"""Bind called waiting tokens and counters to authoritative walk-in bookings."""
import sqlalchemy as sa
from alembic import op

revision = "0014_counter_dispatch"
down_revision = "0013_live_waiting_tokens"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_unique_constraint("uq_live_queue_token_tenant_id", "live_queue_tokens", ["tenant_id", "id"])
    op.drop_constraint("ck_live_queue_token_status", "live_queue_tokens", type_="check")
    op.create_check_constraint("ck_live_queue_token_status", "live_queue_tokens",
                               "status IN ('waiting', 'called', 'cancelled')")
    op.add_column("schedule_bookings", sa.Column("counter_id", sa.Uuid()))
    op.add_column("schedule_bookings", sa.Column("live_queue_token_id", sa.Uuid()))
    op.create_foreign_key("fk_booking_live_queue_token", "schedule_bookings", "live_queue_tokens",
                          ["tenant_id", "live_queue_token_id"], ["tenant_id", "id"])
    op.create_foreign_key("fk_booking_service_counter", "schedule_bookings", "service_counters",
                          ["tenant_id", "counter_id"], ["tenant_id", "id"])
    op.create_unique_constraint("uq_booking_live_queue_token", "schedule_bookings", ["live_queue_token_id"])
    op.create_check_constraint("ck_booking_dispatch_link", "schedule_bookings",
                               "(counter_id IS NULL) = (live_queue_token_id IS NULL)")
    op.create_index("uq_booking_busy_counter", "schedule_bookings", ["tenant_id", "counter_id"], unique=True,
                    postgresql_where=sa.text("counter_id IS NOT NULL AND status IN ('checked_in', 'serving')"))


def downgrade() -> None:
    # Refuse to erase dispatch history. It is an operational record.
    if op.get_bind().execute(sa.text(
        "SELECT EXISTS (SELECT 1 FROM schedule_bookings WHERE counter_id IS NOT NULL)"
    )).scalar():
        raise RuntimeError("Counter dispatch history must be preserved before downgrading.")
    op.drop_index("uq_booking_busy_counter", table_name="schedule_bookings")
    op.drop_constraint("ck_booking_dispatch_link", "schedule_bookings", type_="check")
    op.drop_constraint("uq_booking_live_queue_token", "schedule_bookings", type_="unique")
    op.drop_constraint("fk_booking_service_counter", "schedule_bookings", type_="foreignkey")
    op.drop_constraint("fk_booking_live_queue_token", "schedule_bookings", type_="foreignkey")
    op.drop_column("schedule_bookings", "live_queue_token_id")
    op.drop_column("schedule_bookings", "counter_id")
    op.drop_constraint("ck_live_queue_token_status", "live_queue_tokens", type_="check")
    op.create_check_constraint("ck_live_queue_token_status", "live_queue_tokens", "status IN ('waiting', 'cancelled')")
    op.drop_constraint("uq_live_queue_token_tenant_id", "live_queue_tokens", type_="unique")
