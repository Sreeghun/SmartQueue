"""Store private privileged factors and scoped single-use grants."""

import sqlalchemy as sa
from alembic import op

revision = "0032_privileged_mfa"
down_revision = "0031_media_processing"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "privileged_mfa_factors",
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True,
        ),
        sa.Column("version", sa.Uuid(), nullable=False),
        sa.Column("sealed_payload", sa.LargeBinary(), nullable=False),
        sa.Column("last_counter", sa.BigInteger()),
        sa.Column("failed_attempts", sa.SmallInteger(), server_default="0", nullable=False),
        sa.Column("attempt_window_end", sa.DateTime(timezone=True)),
        sa.Column("disabled_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "octet_length(sealed_payload) BETWEEN 53 AND 84 "
            "AND substring(sealed_payload FROM 1 FOR 3) = decode('574631', 'hex')",
            name="ck_priv_mfa_sealed_envelope",
        ),
        sa.CheckConstraint("last_counter >= 0", name="ck_priv_mfa_counter"),
        sa.CheckConstraint(
            "failed_attempts BETWEEN 0 AND 5 AND "
            "(failed_attempts = 0) = (attempt_window_end IS NULL)",
            name="ck_priv_mfa_attempt_window",
        ),
    )
    op.create_table(
        "privileged_mfa_grants",
        sa.Column("digest", sa.LargeBinary(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column(
            "session_id", sa.Uuid(), sa.ForeignKey("access_sessions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("action", sa.String(24), nullable=False),
        sa.Column("mutation_digest", sa.String(64), nullable=False),
        sa.Column("factor_version", sa.Uuid(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.ForeignKeyConstraint(
            ["tenant_id", "user_id"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"],
            ondelete="CASCADE", name="fk_priv_mfa_grant_membership",
        ),
        sa.CheckConstraint("octet_length(digest) = 32", name="ck_priv_mfa_grant_digest"),
        sa.CheckConstraint("mutation_digest ~ '^[0-9a-f]{64}$'", name="ck_priv_mfa_mutation_digest"),
        sa.CheckConstraint(
            "action IN ('manage_staff', 'manage_verification', 'manage_mfa')",
            name="ck_priv_mfa_grant_action",
        ),
    )
    op.create_index("ix_priv_mfa_grant_session", "privileged_mfa_grants", ["session_id"])
    op.create_index("ix_priv_mfa_grant_expiry", "privileged_mfa_grants", ["user_id", "expires_at"])
    op.create_index("ix_priv_mfa_grant_member", "privileged_mfa_grants", ["tenant_id", "user_id"])


def downgrade() -> None:
    op.drop_table("privileged_mfa_grants")
    op.drop_table("privileged_mfa_factors")
