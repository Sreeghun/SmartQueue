"""Add identity-bound staff invitations and workspace audit records."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0009_staff_access"
down_revision = "0008_recurring_availability"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "staff_invitations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("identity_digest", sa.String(64), nullable=False),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("invited_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("role IN ('manager', 'receptionist')", name="ck_staff_invite_role"),
        sa.CheckConstraint("status IN ('pending', 'accepted', 'revoked')", name="ck_staff_invite_status"),
    )
    op.create_index("ix_staff_invite_identity", "staff_invitations", ["identity_digest", "status", "expires_at"])
    op.create_index("ix_staff_invite_tenant", "staff_invitations", ["tenant_id", "status"])
    op.create_index("uq_staff_invite_pending", "staff_invitations", ["tenant_id", "identity_digest"],
                    unique=True, postgresql_where=sa.text("status = 'pending'"))
    op.create_table(
        "workspace_audit",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("action", sa.String(48), nullable=False),
        sa.Column("subject_id", sa.Uuid(), nullable=False),
        sa.Column("detail", JSONB(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_workspace_audit_tenant_created", "workspace_audit", ["tenant_id", "created_at", "id"])


def downgrade() -> None:
    op.drop_table("workspace_audit")
    op.drop_table("staff_invitations")
