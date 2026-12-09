"""Synthetic private registry evidence for the test review workflow."""

import sqlalchemy as sa
from alembic import op

revision = "0046_test_business_evidence"
down_revision = "0045_test_business_decisions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "business_verification_test_evidence",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("business_verification_requests.tenant_id"), primary_key=True),
        sa.Column("submitted_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("registry_reference", sa.String(13), nullable=False),
        sa.Column("submitted_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
        sa.CheckConstraint("registry_reference ~ '^TEST-[A-Z0-9]{8}$'", name="ck_test_business_evidence_reference"),
    )


def downgrade() -> None:
    op.drop_table("business_verification_test_evidence")
