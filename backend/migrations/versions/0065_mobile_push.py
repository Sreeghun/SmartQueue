"""Session-scoped push opt-in and private delivery outbox."""
import sqlalchemy as sa
from alembic import op

revision = "0065_mobile_push"
down_revision = "0064_walk_in_call_repeat"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "mobile_push_registrations",
        sa.Column("session_id", sa.Uuid(), sa.ForeignKey("access_sessions.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("address_digest", sa.String(64), nullable=False, unique=True),
        sa.Column("address_ciphertext", sa.String(384), nullable=False),
        sa.Column("enabled_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_table(
        "mobile_push_alerts",
        sa.Column("session_id", sa.Uuid(), sa.ForeignKey("mobile_push_registrations.session_id", ondelete="CASCADE"),
                  primary_key=True),
        sa.Column("kind", sa.String(10), primary_key=True),
        sa.Column("source_id", sa.Uuid(), primary_key=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("claimed_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("kind IN ('proposal', 'waitlist')", name="ck_mobile_push_kind"),
    )
    op.create_index("ix_mobile_push_unclaimed", "mobile_push_alerts", ["expires_at"],
                    postgresql_where=sa.text("claimed_at IS NULL"))


def downgrade() -> None:
    op.drop_index("ix_mobile_push_unclaimed", table_name="mobile_push_alerts")
    op.drop_table("mobile_push_alerts")
    op.drop_table("mobile_push_registrations")
