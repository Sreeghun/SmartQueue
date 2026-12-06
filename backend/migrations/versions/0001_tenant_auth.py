"""Create tenant membership and verified-identity session tables."""

import sqlalchemy as sa
from alembic import op

revision = "0001_tenant_auth"
down_revision = None
branch_labels = None
depends_on = None


def created_at() -> sa.Column:
    return sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("identity_digest", sa.String(64), nullable=False, unique=True),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=False),
        created_at(),
    )
    op.create_table(
        "tenants",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("slug", sa.String(100), nullable=False, unique=True),
        sa.Column("category", sa.String(80), nullable=False),
        sa.Column("timezone", sa.String(128), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="active"),
        sa.CheckConstraint("status IN ('active', 'pending', 'suspended')", name="ck_tenants_status"),
        created_at(),
    )
    op.create_table(
        "tenant_memberships",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="active"),
        sa.CheckConstraint(
            "role IN ('owner', 'manager', 'receptionist', 'counter_staff')",
            name="ck_tenant_memberships_role",
        ),
        sa.CheckConstraint("status IN ('active', 'inactive')", name="ck_tenant_memberships_status"),
        created_at(),
    )
    op.create_index(
        "ix_tenant_memberships_user_status", "tenant_memberships", ["user_id", "status", "tenant_id"],
    )
    op.create_table(
        "otp_challenges",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("identity_digest", sa.String(64), nullable=False),
        sa.Column("requester_digest", sa.String(64), nullable=False),
        sa.Column("purpose", sa.String(8), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True)),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.CheckConstraint("purpose IN ('register', 'login')", name="ck_otp_challenges_purpose"),
        sa.CheckConstraint("attempts >= 0", name="ck_otp_challenges_attempts"),
        created_at(),
    )
    op.create_index(
        "ix_otp_challenges_identity_created", "otp_challenges", ["identity_digest", "created_at"],
    )
    op.create_index(
        "ix_otp_challenges_requester_created", "otp_challenges", ["requester_digest", "created_at"],
    )
    op.create_table(
        "access_sessions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("token_digest", sa.String(64), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        created_at(),
    )
    op.create_index("ix_access_sessions_user_id", "access_sessions", ["user_id"])


def downgrade() -> None:
    op.drop_table("access_sessions")
    op.drop_table("otp_challenges")
    op.drop_table("tenant_memberships")
    op.drop_table("tenants")
    op.drop_table("users")
