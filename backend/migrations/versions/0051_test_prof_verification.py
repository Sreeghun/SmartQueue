"""Add private, synthetic professional verification request intake."""

import sqlalchemy as sa
from alembic import op

revision = "0051_test_prof_verification"
down_revision = "0050_waitlist_reoffer_opt_in"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "test_professional_verification_requests",
        sa.Column("tenant_id", sa.Uuid(), primary_key=True),
        sa.Column("professional_id", sa.Uuid(), primary_key=True),
        sa.Column("requested_by", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("specialty", sa.String(120), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(
            ["tenant_id", "professional_id"], ["schedule_professionals.tenant_id", "schedule_professionals.id"],
            name="fk_test_prof_verif_professional",
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id", "requested_by"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"],
            name="fk_test_prof_verif_owner",
        ),
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM test_professional_verification_requests)")):
        raise RuntimeError("Cannot discard professional verification requests.")
    op.drop_table("test_professional_verification_requests")
