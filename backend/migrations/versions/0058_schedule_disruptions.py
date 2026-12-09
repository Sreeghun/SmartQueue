"""Private, advisory schedule disruption records."""
import sqlalchemy as sa
from alembic import op

revision = "0058_schedule_disruptions"
down_revision = "0057_rating_moderation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "schedule_disruptions",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), primary_key=True),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("cause", sa.String(24), nullable=False),
        sa.Column("branch_id", sa.Uuid()),
        sa.Column("professional_id", sa.Uuid()),
        sa.Column("resource_id", sa.Uuid()),
        sa.Column("start_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("end_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("resolved_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(("tenant_id", "branch_id"), ("business_branches.tenant_id", "business_branches.id"),
                                name="fk_disruption_branch"),
        sa.ForeignKeyConstraint(("tenant_id", "professional_id"),
                                ("schedule_professionals.tenant_id", "schedule_professionals.id"),
                                name="fk_disruption_professional"),
        sa.ForeignKeyConstraint(("tenant_id", "branch_id", "resource_id"),
                                ("business_resources.tenant_id", "business_resources.branch_id",
                                 "business_resources.id"), name="fk_disruption_resource"),
        sa.CheckConstraint(
            "(cause = 'branch_closure' AND branch_id IS NOT NULL AND professional_id IS NULL "
            "AND resource_id IS NULL) OR "
            "(cause = 'staff_absence' AND branch_id IS NULL AND professional_id IS NOT NULL "
            "AND resource_id IS NULL) OR "
            "(cause = 'equipment_failure' AND branch_id IS NOT NULL AND professional_id IS NULL "
            "AND resource_id IS NOT NULL)", name="ck_disruption_subject"),
        sa.CheckConstraint("end_at > start_at AND end_at - start_at <= interval '168 hours'",
                           name="ck_disruption_interval"),
    )
    op.create_index("ix_disruption_tenant_start", "schedule_disruptions", ["tenant_id", "start_at", "id"])


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM schedule_disruptions)")):
        raise RuntimeError("Cannot discard recorded disruption history.")
    op.drop_index("ix_disruption_tenant_start", table_name="schedule_disruptions")
    op.drop_table("schedule_disruptions")
