"""Persist narrowly scoped, expiring privileged identity and enrollment proofs."""

import sqlalchemy as sa
from alembic import op

revision = "0034_privileged_mfa_enrollment"
down_revision = "0033_media_review"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "privileged_mfa_challenges",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column(
            "session_id", sa.Uuid(), sa.ForeignKey("access_sessions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("purpose", sa.String(12), nullable=False),
        sa.Column("identity_digest", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("identity_attempts", sa.SmallInteger(), server_default="0", nullable=False),
        sa.Column("verified_at", sa.DateTime(timezone=True)),
        sa.Column("factor_version", sa.Uuid()),
        sa.Column("pending_payload", sa.LargeBinary()),
        sa.Column("totp_attempts", sa.SmallInteger(), server_default="0", nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["tenant_id", "user_id"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"],
            ondelete="CASCADE", name="fk_priv_mfa_challenge_member",
        ),
        sa.CheckConstraint("purpose IN ('enroll', 'reverify')", name="ck_priv_mfa_challenge_purpose"),
        sa.CheckConstraint("identity_digest ~ '^[0-9a-f]{64}$'", name="ck_priv_mfa_challenge_identity"),
        sa.CheckConstraint("expires_at > created_at", name="ck_priv_mfa_challenge_expiry"),
        sa.CheckConstraint(
            "identity_attempts BETWEEN 0 AND 5 AND totp_attempts BETWEEN 0 AND 5",
            name="ck_priv_mfa_challenge_attempts",
        ),
        sa.CheckConstraint(
            "(verified_at IS NULL AND factor_version IS NULL AND pending_payload IS NULL "
            "AND confirmed_at IS NULL AND totp_attempts = 0) OR "
            "(verified_at IS NOT NULL AND purpose = 'reverify' AND factor_version IS NULL "
            "AND pending_payload IS NULL AND confirmed_at IS NULL AND totp_attempts = 0) OR "
            "(verified_at IS NOT NULL AND purpose = 'enroll' AND factor_version IS NOT NULL "
            "AND ((confirmed_at IS NULL AND pending_payload IS NOT NULL "
            "AND octet_length(pending_payload) BETWEEN 53 AND 84 "
            "AND substring(pending_payload FROM 1 FOR 3) = decode('574631', 'hex')) "
            "OR (confirmed_at IS NOT NULL AND pending_payload IS NULL)))",
            name="ck_priv_mfa_challenge_state",
        ),
    )

    op.create_index("ix_priv_mfa_challenge_user_created", "privileged_mfa_challenges", ["user_id", "created_at"])
    op.create_index("ix_priv_mfa_challenge_session", "privileged_mfa_challenges", ["session_id"])
    op.create_index("ix_priv_mfa_challenge_member", "privileged_mfa_challenges", ["tenant_id", "user_id"])


def downgrade() -> None:
    op.drop_table("privileged_mfa_challenges")
