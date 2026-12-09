"""Store a one-shot priority marker and protect the bypassed FIFO head."""

import sqlalchemy as sa
from alembic import op

revision = "0055_live_queue_priority"
down_revision = "0054_live_queue_rejoin_time"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for name in ("priority_pending", "priority_bypassed"):
        op.add_column("live_queue_tokens", sa.Column(name, sa.Boolean(), nullable=False, server_default=sa.false()))
    op.create_check_constraint("ck_live_queue_pending_priority", "live_queue_tokens",
                               "NOT priority_pending OR status = 'waiting'")
    op.create_index("uq_live_queue_pending_priority", "live_queue_tokens", ["tenant_id", "session_id"],
                    unique=True, postgresql_where=sa.text("priority_pending"))


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM live_queue_tokens WHERE priority_pending OR priority_bypassed)")):
        raise RuntimeError("Cannot discard active or previously consumed queue-priority state.")
    op.drop_index("uq_live_queue_pending_priority", table_name="live_queue_tokens")
    op.drop_constraint("ck_live_queue_pending_priority", "live_queue_tokens", type_="check")
    op.drop_column("live_queue_tokens", "priority_bypassed")
    op.drop_column("live_queue_tokens", "priority_pending")
