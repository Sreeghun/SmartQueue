"""Store tenant-owned service queue sessions and enforce a single open lane."""
import sqlalchemy as sa
from alembic import op

revision = "0012_live_queue_sessions"
down_revision = "0011_service_counters"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "live_queue_sessions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("business_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(16), server_default="open", nullable=False),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("closed_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("tenant_id", "id", name="uq_live_queue_session_tenant_id"),
        sa.ForeignKeyConstraint(["tenant_id", "service_id"], ["services.tenant_id", "services.id"]),
        sa.CheckConstraint("status IN ('open', 'paused', 'closed')", name="ck_live_queue_session_status"),
        sa.CheckConstraint("version > 0", name="ck_live_queue_session_version"),
        sa.CheckConstraint("(status = 'closed') = (closed_at IS NOT NULL)", name="ck_live_queue_session_closed_at"),
    )
    op.create_index("uq_live_queue_session_active_service", "live_queue_sessions", ["tenant_id", "service_id"],
                    unique=True, postgresql_where=sa.text("status IN ('open', 'paused')"))
    op.create_index("ix_live_queue_sessions_tenant_day", "live_queue_sessions", ["tenant_id", "business_date", "id"])


def downgrade() -> None:
    op.drop_table("live_queue_sessions")
