"""Index newest-first appointment offer history for a selected tenant."""
from alembic import op

revision = "0069_appointment_offer_history"
down_revision = "0068_incident_proposal_audit"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index("ix_appointment_offers_history", "appointment_offers", ["tenant_id", "created_at", "id"])


def downgrade() -> None:
    op.drop_index("ix_appointment_offers_history", table_name="appointment_offers")
