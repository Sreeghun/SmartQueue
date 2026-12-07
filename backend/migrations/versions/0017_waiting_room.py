"""Add explicit expiring grants for token-only waiting room displays."""
import sqlalchemy as sa
from alembic import op

revision = "0017_waiting_room"
down_revision = "0016_walk_in_recovery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table("waiting_room_grants",
                    sa.Column("tenant_id", sa.Uuid(), primary_key=True),
                    sa.Column("session_id", sa.Uuid(), primary_key=True),
                    sa.Column("key_digest", sa.String(64), nullable=False),
                    sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
                    sa.Column("revoked_at", sa.DateTime(timezone=True)),
                    sa.ForeignKeyConstraint(["tenant_id", "session_id"],
                                            ["live_queue_sessions.tenant_id", "live_queue_sessions.id"]),
                    sa.UniqueConstraint("key_digest", name="uq_waiting_room_key_digest"))


def downgrade() -> None:
    # Removing the grant table removes access; there are no bookings in it.
    op.drop_table("waiting_room_grants")
