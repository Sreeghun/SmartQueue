"""Persist only the digest of printed attendee ticket references."""
import sqlalchemy as sa
from alembic import op

revision = "0019_ticket_references"
down_revision = "0018_kiosk_grants"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("live_queue_tokens", sa.Column("ticket_reference_digest", sa.String(64)))
    op.create_unique_constraint("uq_live_queue_ticket_reference", "live_queue_tokens", ["ticket_reference_digest"])


def downgrade() -> None:
    op.drop_constraint("uq_live_queue_ticket_reference", "live_queue_tokens", type_="unique")
    op.drop_column("live_queue_tokens", "ticket_reference_digest")
