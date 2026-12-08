"""Store only the digest and validity conditions of an appointment QR."""
import sqlalchemy as sa
from alembic import op

revision = "0028_appointment_check_in"
down_revision = "0027_dependent_profiles"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("schedule_bookings", sa.Column("check_in_digest", sa.String(64)))
    op.add_column("schedule_bookings", sa.Column("check_in_expires_at", sa.DateTime(timezone=True)))
    op.add_column("schedule_bookings", sa.Column("check_in_version", sa.Integer()))
    op.create_index("uq_booking_check_in_digest", "schedule_bookings", ["check_in_digest"], unique=True,
                    postgresql_where=sa.text("check_in_digest IS NOT NULL"))


def downgrade() -> None:
    op.drop_index("uq_booking_check_in_digest", table_name="schedule_bookings")
    for name in ("check_in_version", "check_in_expires_at", "check_in_digest"):
        op.drop_column("schedule_bookings", name)
