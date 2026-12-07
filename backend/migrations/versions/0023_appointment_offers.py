"""Add exclusive, expiring appointment offers and fulfilled waitlist state."""
import sqlalchemy as sa
from alembic import op

revision = "0023_appointment_offers"
down_revision = "0022_locations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_appointment_waitlist_status", "appointment_waitlist", type_="check")
    op.create_check_constraint("ck_appointment_waitlist_status", "appointment_waitlist",
                               "status IN ('waiting', 'cancelled', 'fulfilled')")
    op.create_unique_constraint("uq_appointment_waitlist_offer_identity", "appointment_waitlist",
                                ["tenant_id", "id", "service_id", "customer_id"])
    op.create_unique_constraint("uq_schedule_slot_offer_identity", "schedule_slots", ["tenant_id", "id", "service_id"])
    op.create_unique_constraint("uq_schedule_booking_offer_identity", "schedule_bookings",
                                ["tenant_id", "slot_id", "customer_id", "id"])
    op.create_table(
        "appointment_offers",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("slot_id", sa.Uuid(), nullable=False),
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("waitlist_id", sa.Uuid(), nullable=False),
        sa.Column("customer_id", sa.Uuid(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("request_digest", sa.String(64), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="offered"),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("booking_id", sa.Uuid()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["tenant_id", "slot_id", "service_id"],
                                ["schedule_slots.tenant_id", "schedule_slots.id", "schedule_slots.service_id"]),
        sa.ForeignKeyConstraint(["tenant_id", "waitlist_id", "service_id", "customer_id"],
                                ["appointment_waitlist.tenant_id", "appointment_waitlist.id",
                                 "appointment_waitlist.service_id", "appointment_waitlist.customer_id"]),
        sa.ForeignKeyConstraint(["tenant_id", "created_by"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"]),
        sa.ForeignKeyConstraint(["tenant_id", "slot_id", "customer_id", "booking_id"],
                                ["schedule_bookings.tenant_id", "schedule_bookings.slot_id",
                                 "schedule_bookings.customer_id", "schedule_bookings.id"]),
        sa.UniqueConstraint("tenant_id", "created_by", "request_digest", name="uq_appointment_offer_request"),
        sa.UniqueConstraint("tenant_id", "slot_id", "waitlist_id", name="uq_appointment_offer_attempt"),
        sa.UniqueConstraint("booking_id", name="uq_appointment_offer_booking"),
        sa.CheckConstraint("status IN ('offered', 'accepted', 'declined', 'revoked', 'expired')",
                           name="ck_appointment_offer_status"),
        sa.CheckConstraint("version > 0 AND expires_at > created_at", name="ck_appointment_offer_validity"),
        sa.CheckConstraint("(status = 'accepted') = (booking_id IS NOT NULL)", name="ck_appointment_offer_booking"),
    )
    op.create_index("uq_appointment_offer_slot_hold", "appointment_offers", ["tenant_id", "slot_id"],
                    unique=True, postgresql_where=sa.text("status = 'offered'"))
    op.create_index("uq_appointment_offer_waitlist_hold", "appointment_offers", ["tenant_id", "waitlist_id"],
                    unique=True, postgresql_where=sa.text("status = 'offered'"))
    op.create_index("ix_appointment_offers_customer", "appointment_offers", ["customer_id", "created_at", "id"])
    op.create_index("ix_appointment_offers_service", "appointment_offers", ["tenant_id", "service_id", "status"])


def downgrade() -> None:
    # Do not rewrite fulfilled appointment history solely to support a rollback.
    op.execute(sa.text("DO $$ BEGIN IF EXISTS (SELECT 1 FROM appointment_waitlist WHERE status = 'fulfilled') "
                       "THEN RAISE EXCEPTION 'Fulfilled waitlist history requires revision 0023'; END IF; END $$"))
    op.drop_table("appointment_offers")
    op.drop_constraint("uq_schedule_booking_offer_identity", "schedule_bookings", type_="unique")
    op.drop_constraint("uq_schedule_slot_offer_identity", "schedule_slots", type_="unique")
    op.drop_constraint("uq_appointment_waitlist_offer_identity", "appointment_waitlist", type_="unique")
    op.drop_constraint("ck_appointment_waitlist_status", "appointment_waitlist", type_="check")
    op.create_check_constraint("ck_appointment_waitlist_status", "appointment_waitlist",
                               "status IN ('waiting', 'cancelled')")
