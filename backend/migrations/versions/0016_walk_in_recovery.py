"""Preserve token identity while releasing skipped walk-in capacity."""
import sqlalchemy as sa
from alembic import op

revision = "0016_walk_in_recovery"
down_revision = "0015_counter_invitations"
branch_labels = None
depends_on = None

BOOKING = "schedule_bookings"
TOKEN = "live_queue_tokens"
BASE_BOOKING = "'confirmed', 'checked_in', 'serving', 'completed', 'cancelled', 'no_show'"
BASE_TOKEN = "'waiting', 'called', 'cancelled'"


def booking_constraints(recovery: bool) -> None:
    extra = ", 'skipped'" if recovery else ""
    op.drop_constraint("ck_booking_status", BOOKING, type_="check")
    op.create_check_constraint("ck_booking_status", BOOKING, f"status IN ({BASE_BOOKING}{extra})")
    op.drop_index("uq_booking_active_slot", table_name=BOOKING)
    op.create_index("uq_booking_active_slot", BOOKING, ["tenant_id", "slot_id"], unique=True,
                    postgresql_where=sa.text(f"status NOT IN ('cancelled', 'no_show'{extra})"))


def token_constraints(recovery: bool) -> None:
    extra = ", 'skipped'" if recovery else ""
    op.drop_constraint("ck_live_queue_token_status", TOKEN, type_="check")
    op.create_check_constraint("ck_live_queue_token_status", TOKEN, f"status IN ({BASE_TOKEN}{extra})")
    op.drop_constraint("ck_live_queue_token_positive", TOKEN, type_="check")
    rule = "version > 0 AND token_number > 0" + (" AND queue_order >= token_number" if recovery else "")
    op.create_check_constraint("ck_live_queue_token_positive", TOKEN, rule)
    op.drop_index("ix_live_queue_token_waiting", table_name=TOKEN)
    columns = ["tenant_id", "session_id", "queue_order", "token_number"] if recovery else [
        "tenant_id", "session_id", "token_number"]
    op.create_index("ix_live_queue_token_waiting", TOKEN, columns, postgresql_where=sa.text("status = 'waiting'"))


def upgrade() -> None:
    op.add_column(TOKEN, sa.Column("queue_order", sa.BigInteger()))
    op.execute(sa.text("UPDATE live_queue_tokens SET queue_order = token_number"))
    op.alter_column(TOKEN, "queue_order", nullable=False)
    booking_constraints(True)
    token_constraints(True)


def downgrade() -> None:
    if op.get_bind().execute(sa.text(
        "SELECT EXISTS (SELECT 1 FROM live_queue_tokens WHERE status = 'skipped' OR queue_order <> token_number)"
    )).scalar():
        raise RuntimeError("Walk-in recovery history must be preserved before downgrading.")
    booking_constraints(False)
    token_constraints(False)
    op.drop_column(TOKEN, "queue_order")
