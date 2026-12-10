"""Store the current group finish-by separately from immutable checkout receipts."""
import sqlalchemy as sa
from alembic import op

revision = "0067_group_current_deadline"
down_revision = "0066_walk_in_hold"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("schedule_booking_groups", sa.Column("current_deadline", sa.DateTime(timezone=True)))
    op.execute(sa.text("""
        UPDATE schedule_booking_groups
        SET current_deadline = CAST(receipt ->> 'deadline' AS TIMESTAMP WITH TIME ZONE)
        WHERE receipt ->> 'deadline' IS NOT NULL
    """))


def downgrade() -> None:
    op.drop_column("schedule_booking_groups", "current_deadline")
