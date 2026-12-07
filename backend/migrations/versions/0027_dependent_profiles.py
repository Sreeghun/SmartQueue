"""Store account-private dependent profiles and their booking links."""
import sqlalchemy as sa
from alembic import op

revision = "0027_dependent_profiles"
down_revision = "0026_reschedule_proposals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "dependent_profiles",
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("owner_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("owner_id", "id", name="uq_dependent_owner_identity"),
        sa.CheckConstraint("char_length(name) BETWEEN 1 AND 80", name="ck_dependent_name_length"),
    )
    op.create_index("ix_dependents_owner_active", "dependent_profiles", ["owner_id", "archived_at"])
    op.add_column("schedule_bookings", sa.Column("dependent_id", sa.Uuid()))
    op.create_foreign_key("fk_booking_dependent_owner", "schedule_bookings", "dependent_profiles",
                          ["customer_id", "dependent_id"], ["owner_id", "id"])
    op.create_check_constraint("ck_booking_dependent_customer", "schedule_bookings",
                               "dependent_id IS NULL OR (customer_id IS NOT NULL AND source = 'self')")


def downgrade() -> None:
    op.drop_constraint("ck_booking_dependent_customer", "schedule_bookings", type_="check")
    op.drop_constraint("fk_booking_dependent_owner", "schedule_bookings", type_="foreignkey")
    op.drop_column("schedule_bookings", "dependent_id")
    op.drop_table("dependent_profiles")
