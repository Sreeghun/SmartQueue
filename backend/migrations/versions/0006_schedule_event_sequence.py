"""Add a durable reservation-event replay position."""

import sqlalchemy as sa
from alembic import op

revision = "0006_schedule_event_sequence"
down_revision = "0005_booking_token_counter"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("schedule_events", sa.Column("sequence", sa.BigInteger(), sa.Identity(), nullable=False))
    op.create_index(
        "ix_schedule_events_tenant_sequence", "schedule_events", ["tenant_id", "sequence"], unique=True,
    )


def downgrade() -> None:
    op.drop_index("ix_schedule_events_tenant_sequence", table_name="schedule_events")
    op.drop_column("schedule_events", "sequence")
