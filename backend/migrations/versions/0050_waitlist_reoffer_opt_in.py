"""Store explicit, one-time waitlist reoffer authorization."""

import sqlalchemy as sa
from alembic import op

revision = "0050_waitlist_reoffer_opt_in"
down_revision = "0049_test_media_purge"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "appointment_offers",
        sa.Column("auto_reoffer", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("appointment_offers", "auto_reoffer")
