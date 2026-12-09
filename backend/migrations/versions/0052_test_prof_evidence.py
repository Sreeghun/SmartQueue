"""Store bounded synthetic evidence for private professional requests."""

import sqlalchemy as sa
from alembic import op

revision = "0052_test_prof_evidence"
down_revision = "0051_test_prof_verification"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "test_professional_verification_evidence",
        sa.Column("tenant_id", sa.Uuid(), primary_key=True),
        sa.Column("professional_id", sa.Uuid(), primary_key=True),
        sa.Column("registry_reference", sa.String(13), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(
            ["tenant_id", "professional_id"],
            ["test_professional_verification_requests.tenant_id",
             "test_professional_verification_requests.professional_id"],
            name="fk_test_prof_evidence_request",
        ),
        sa.CheckConstraint("registry_reference ~ '^TEST-[A-Z0-9]{8}$'", name="ck_test_prof_evidence_reference"),
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM test_professional_verification_evidence)")):
        raise RuntimeError("Cannot discard professional verification evidence.")
    op.drop_table("test_professional_verification_evidence")
