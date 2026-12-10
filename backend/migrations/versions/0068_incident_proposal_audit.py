"""Index the exact recorded incident link in existing proposal audit records."""
import sqlalchemy as sa
from alembic import op

revision = "0068_incident_proposal_audit"
down_revision = "0067_group_current_deadline"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index("ix_workspace_audit_disruption_proposals", "workspace_audit",
                    ["tenant_id", sa.text("(detail ->> 'incident_id')"), "created_at", "id"],
                    postgresql_where=sa.text("action = 'reschedule_proposal_issued'"))


def downgrade() -> None:
    op.drop_index("ix_workspace_audit_disruption_proposals", table_name="workspace_audit")
