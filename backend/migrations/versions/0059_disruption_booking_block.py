"""Opt-in appointment blocking for recorded disruptions."""
import sqlalchemy as sa
from alembic import op

revision = "0059_disruption_booking_block"
down_revision = "0058_schedule_disruptions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("schedule_disruptions", sa.Column(
        "blocks_appointments", sa.Boolean(), nullable=False, server_default=sa.false(),
    ))
    op.create_index("ix_disruption_active_block", "schedule_disruptions", ["tenant_id", "start_at"],
                    postgresql_where=sa.text("blocks_appointments AND resolved_at IS NULL"))


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM schedule_disruptions WHERE blocks_appointments)")):
        raise RuntimeError("Cannot discard an appointment-blocking disruption or its history.")
    op.drop_index("ix_disruption_active_block", table_name="schedule_disruptions")
    op.drop_column("schedule_disruptions", "blocks_appointments")
