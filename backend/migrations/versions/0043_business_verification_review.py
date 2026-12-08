"""Test-only platform reviewer authority and pending-queue ordering."""

import sqlalchemy as sa
from alembic import op

revision = "0043_business_review"
down_revision = "0042_business_verification"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "business_verification_test_reviewers",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), primary_key=True),
    )
    op.create_index(
        "ix_business_verification_submitted", "business_verification_requests",
        ["submitted_at", "tenant_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_business_verification_submitted", table_name="business_verification_requests")
    op.drop_table("business_verification_test_reviewers")
