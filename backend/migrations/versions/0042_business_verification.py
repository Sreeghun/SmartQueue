"""Private, owner-submitted business verification requests."""

import sqlalchemy as sa
from alembic import op

revision = "0042_business_verification"
down_revision = "0041_mfa_replacement_confirm"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "business_verification_requests",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), primary_key=True),
        sa.Column("requested_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("submitted_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
        sa.Column("business_name", sa.String(160), nullable=False),
        sa.Column("business_slug", sa.String(100), nullable=False),
        sa.Column("business_category", sa.String(80), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("business_verification_requests")
