"""Store immutable synthetic professional decisions linked to existing evidence."""

import sqlalchemy as sa
from alembic import op

revision = "0053_test_prof_decision"
down_revision = "0052_test_prof_evidence"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "test_professional_verification_decisions",
        sa.Column("tenant_id", sa.Uuid(), primary_key=True),
        sa.Column("professional_id", sa.Uuid(), primary_key=True),
        sa.Column("reviewed_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("decision", sa.String(8), nullable=False),
        sa.Column("reason", sa.String(24), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(
            ["tenant_id", "professional_id"],
            ["test_professional_verification_evidence.tenant_id",
             "test_professional_verification_evidence.professional_id"],
            name="fk_test_prof_decision_evidence",
        ),
        sa.CheckConstraint(
            "(decision = 'approved' AND reason = 'details_confirmed') OR "
            "(decision = 'rejected' AND reason IN ('details_mismatch', 'insufficient_evidence'))",
            name="ck_test_prof_decision_reason",
        ),
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM test_professional_verification_decisions)")):
        raise RuntimeError("Cannot discard professional verification decisions.")
    op.drop_table("test_professional_verification_decisions")
