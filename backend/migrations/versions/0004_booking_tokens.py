"""Stable per-business token numbers for all existing and new reservations."""
import sqlalchemy as sa
from alembic import op

revision = "0004_booking_tokens"
down_revision = "0003_scheduling"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("schedule_bookings", sa.Column("token_number", sa.BigInteger(), nullable=True))
    op.execute("""UPDATE schedule_bookings AS b SET token_number = ranked.n
        FROM (SELECT id, row_number() OVER (PARTITION BY tenant_id ORDER BY created_at, id) AS n
              FROM schedule_bookings) AS ranked WHERE ranked.id = b.id""")
    op.alter_column("schedule_bookings", "token_number", nullable=False)
    op.create_unique_constraint("uq_booking_token", "schedule_bookings", ["tenant_id", "token_number"])
    op.create_check_constraint("ck_booking_token", "schedule_bookings", "token_number > 0")


def downgrade() -> None:
    op.drop_constraint("ck_booking_token", "schedule_bookings", type_="check")
    op.drop_constraint("uq_booking_token", "schedule_bookings", type_="unique")
    op.drop_column("schedule_bookings", "token_number")
