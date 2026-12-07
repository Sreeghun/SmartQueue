"""Add versioned service modes while preserving all existing scheduling behavior."""
import sqlalchemy as sa
from alembic import op

revision = "0020_service_modes"
down_revision = "0019_ticket_references"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("services", sa.Column("mode", sa.String(16), nullable=False, server_default="hybrid"))
    op.add_column("services", sa.Column("mode_version", sa.Integer(), nullable=False, server_default="1"))
    op.create_check_constraint("ck_services_mode", "services",
                               "mode IN ('hybrid', 'appointment_only', 'queue_only')")
    op.create_check_constraint("ck_services_mode_version", "services", "mode_version > 0")


def downgrade() -> None:
    op.drop_constraint("ck_services_mode_version", "services", type_="check")
    op.drop_constraint("ck_services_mode", "services", type_="check")
    op.drop_column("services", "mode_version")
    op.drop_column("services", "mode")
