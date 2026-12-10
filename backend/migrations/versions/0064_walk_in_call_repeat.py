"""Record one recall cue per dispatched walk-in booking."""
import sqlalchemy as sa
from alembic import op

revision = "0064_walk_in_call_repeat"
down_revision = "0063_branch_opening_hours"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("schedule_bookings", sa.Column(
        "call_repeated", sa.Boolean(), nullable=False, server_default=sa.text("false"),
    ))
    op.create_check_constraint("ck_booking_repeat_requires_queue", "schedule_bookings",
                               "NOT call_repeated OR live_queue_token_id IS NOT NULL")


def downgrade() -> None:
    op.drop_constraint("ck_booking_repeat_requires_queue", "schedule_bookings", type_="check")
    op.drop_column("schedule_bookings", "call_repeated")
