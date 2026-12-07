"""Persist consent-based staff appointment change proposals."""
import sqlalchemy as sa
from alembic import op

revision = "0026_reschedule_proposals"
down_revision = "0025_appointment_closures"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "reschedule_proposals",
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("booking_id", sa.Uuid(), nullable=False),
        sa.Column("original_slot_id", sa.Uuid(), nullable=False),
        sa.Column("customer_id", sa.Uuid(), nullable=False),
        sa.Column("slot_id", sa.Uuid(), nullable=False),
        sa.Column("booking_version", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(16), server_default="pending", nullable=False),
        sa.ForeignKeyConstraint(
            ["tenant_id", "original_slot_id", "customer_id", "booking_id"],
            ["schedule_bookings.tenant_id", "schedule_bookings.slot_id",
             "schedule_bookings.customer_id", "schedule_bookings.id"],
            name="fk_proposal_original_booking",
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id", "slot_id"], ["schedule_slots.tenant_id", "schedule_slots.id"],
            name="fk_proposal_replacement_slot",
        ),
        sa.CheckConstraint("status IN ('pending', 'accepted', 'declined')", name="ck_proposal_status"),
        sa.CheckConstraint("booking_version > 0", name="ck_proposal_booking_version"),
    )
    op.create_index("ix_proposals_customer_created", "reschedule_proposals", ["customer_id", "created_at"])
    op.create_index("ix_proposals_booking", "reschedule_proposals", ["booking_id"])


def downgrade() -> None:
    op.drop_table("reschedule_proposals")
