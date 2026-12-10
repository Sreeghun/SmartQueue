"""Preserve dispatched counter capacity while a walk-in call is on hold."""
import sqlalchemy as sa
from alembic import op

revision = "0066_walk_in_hold"
down_revision = "0065_mobile_push"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("schedule_bookings", sa.Column(
        "call_held", sa.Boolean(), nullable=False, server_default=sa.text("false"),
    ))
    op.create_check_constraint("ck_booking_hold_requires_active_call", "schedule_bookings",
                               "NOT call_held OR (live_queue_token_id IS NOT NULL AND status = 'checked_in')")


def downgrade() -> None:
    op.drop_constraint("ck_booking_hold_requires_active_call", "schedule_bookings", type_="check")
    op.drop_column("schedule_bookings", "call_held")
