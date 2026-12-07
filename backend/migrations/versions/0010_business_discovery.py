"""Owner-provided business details, private favorites and completed-booking ratings."""
import sqlalchemy as sa
from alembic import op

revision = "0010_business_discovery"
down_revision = "0009_staff_access"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index("ix_slot_tenant_day", "schedule_slots", ["tenant_id", "starts_at", "id"])
    op.create_table("business_profiles",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), primary_key=True),
        sa.Column("description", sa.String(1000), nullable=False),
        sa.Column("locality", sa.String(200), nullable=False))
    op.create_table("favorite_businesses",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()))
    op.create_table("verified_ratings",
        sa.Column("booking_id", sa.Uuid(), sa.ForeignKey("schedule_bookings.id"), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("stars", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("stars BETWEEN 1 AND 5", name="ck_verified_rating_stars"))
    op.create_index("ix_verified_rating_tenant", "verified_ratings", ["tenant_id"])


def downgrade() -> None:
    op.drop_index("ix_slot_tenant_day", table_name="schedule_slots")
    op.drop_table("verified_ratings")
    op.drop_table("favorite_businesses")
    op.drop_table("business_profiles")
