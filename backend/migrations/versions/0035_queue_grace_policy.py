"""Add one isolated, bounded appointment grace policy per tenant."""
import sqlalchemy as sa
from alembic import op

revision = "0035_queue_grace_policy"
down_revision = "0034_privileged_mfa_enrollment"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "appointment_queue_policies",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("arrival_grace_minutes", sa.Integer(), nullable=False),
        sa.Column("business_recovery_grace_minutes", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.CheckConstraint("arrival_grace_minutes BETWEEN 5 AND 120", name="ck_queue_policy_arrival_grace"),
        sa.CheckConstraint("business_recovery_grace_minutes BETWEEN 10 AND 120", name="ck_queue_policy_business_grace"),
        sa.CheckConstraint("version >= 1", name="ck_queue_policy_version"),
    )


def downgrade() -> None:
    op.drop_table("appointment_queue_policies")
