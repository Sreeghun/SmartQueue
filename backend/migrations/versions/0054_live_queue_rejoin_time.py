"""Store the actual rejoin time for queue wait monitoring."""

import sqlalchemy as sa
from alembic import op

revision = "0054_live_queue_rejoin_time"
down_revision = "0053_test_prof_decision"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # No backfill: the old token issue time isn't evidence of a rejoin time.
    op.add_column("live_queue_tokens", sa.Column("rejoined_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("live_queue_tokens", "rejoined_at")
