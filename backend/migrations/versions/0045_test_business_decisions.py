"""Append-only decisions for test-only business verification."""

import sqlalchemy as sa
from alembic import op

revision = "0045_test_business_decisions"
down_revision = "0044_media_withdrawal"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "business_verification_test_decisions",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("business_verification_requests.tenant_id"), primary_key=True),
        sa.Column("reviewed_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("decision", sa.String(8), nullable=False),
        sa.Column("reason", sa.String(24), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
        sa.CheckConstraint(
            "(decision = 'approved' AND reason = 'details_confirmed') OR "
            "(decision = 'rejected' AND reason IN ('details_mismatch', 'insufficient_evidence'))",
            name="ck_test_business_review_outcome",
        ),
    )


def downgrade() -> None:
    op.drop_table("business_verification_test_decisions")
