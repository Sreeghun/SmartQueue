"""Enable explicitly authorized, rate-limited anonymous kiosk check-in."""
import sqlalchemy as sa
from alembic import op

revision = "0018_kiosk_grants"
down_revision = "0017_waiting_room"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "kiosk_grants",
        sa.Column("tenant_id", sa.Uuid(), primary_key=True),
        sa.Column("session_id", sa.Uuid(), primary_key=True),
        sa.Column("enabled_by", sa.Uuid(), nullable=False),
        sa.Column("key_digest", sa.String(64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
        sa.Column("last_issued_at", sa.DateTime(timezone=True)),
        sa.Column("issued_count", sa.Integer(), nullable=False, server_default="0"),
        sa.ForeignKeyConstraint(["tenant_id", "session_id"], ["live_queue_sessions.tenant_id", "live_queue_sessions.id"]),
        sa.ForeignKeyConstraint(["tenant_id", "enabled_by"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"]),
        sa.UniqueConstraint("key_digest", name="uq_kiosk_grant_digest"),
        sa.CheckConstraint("issued_count >= 0 AND issued_count <= 100", name="ck_kiosk_issued_count"),
    )
    op.create_table(
        "kiosk_receipts",
        sa.Column("tenant_id", sa.Uuid(), primary_key=True),
        sa.Column("session_id", sa.Uuid(), primary_key=True),
        sa.Column("request_digest", sa.String(64), primary_key=True),
        sa.Column("token_number", sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(["tenant_id", "session_id"], ["kiosk_grants.tenant_id", "kiosk_grants.session_id"]),
        sa.CheckConstraint("token_number > 0", name="ck_kiosk_receipt_token"),
    )


def downgrade() -> None:
    op.drop_table("kiosk_receipts")
    op.drop_table("kiosk_grants")
