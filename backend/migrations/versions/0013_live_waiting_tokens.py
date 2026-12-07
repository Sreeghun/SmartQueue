"""Add staff-issued waiting tokens that cannot consume reservation slots."""
import sqlalchemy as sa
from alembic import op

revision = "0013_live_waiting_tokens"
down_revision = "0012_live_queue_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "live_queue_tokens",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=False),
        sa.Column("issued_by", sa.Uuid(), nullable=False),
        sa.Column("token_number", sa.BigInteger(), nullable=False),
        sa.Column("idempotency_key", sa.String(128), nullable=False),
        sa.Column("status", sa.String(16), server_default="waiting", nullable=False),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("cancelled_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["tenant_id", "session_id"], ["live_queue_sessions.tenant_id", "live_queue_sessions.id"]),
        sa.ForeignKeyConstraint(["tenant_id", "issued_by"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"]),
        sa.UniqueConstraint("tenant_id", "token_number", name="uq_live_queue_token_number"),
        sa.UniqueConstraint("tenant_id", "session_id", "issued_by", "idempotency_key", name="uq_live_queue_issue_request"),
        sa.CheckConstraint("status IN ('waiting', 'cancelled')", name="ck_live_queue_token_status"),
        sa.CheckConstraint("version > 0 AND token_number > 0", name="ck_live_queue_token_positive"),
        sa.CheckConstraint("(status = 'cancelled') = (cancelled_at IS NOT NULL)", name="ck_live_queue_token_cancelled_at"),
    )
    op.create_index("ix_live_queue_token_waiting", "live_queue_tokens", ["tenant_id", "session_id", "token_number"],
                    postgresql_where=sa.text("status = 'waiting'"))


def downgrade() -> None:
    op.drop_table("live_queue_tokens")
