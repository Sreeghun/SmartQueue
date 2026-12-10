"""Optional branch-specific hours, independent of business hours and scheduling."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0063_branch_opening_hours"
down_revision = "0062_business_opening_hours"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("business_branches", sa.Column(
        "opening_hours", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb"),
    ))
    op.create_check_constraint("ck_business_branch_hours_array", "business_branches",
                               "jsonb_typeof(opening_hours) = 'array'")


def downgrade() -> None:
    op.drop_constraint("ck_business_branch_hours_array", "business_branches", type_="check")
    op.drop_column("business_branches", "opening_hours")
