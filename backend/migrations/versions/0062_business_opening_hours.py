"""Optional customer-visible hours. No inferred staff schedule is published."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0062_business_opening_hours"
down_revision = "0061_rating_test_disputes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("business_profiles", sa.Column(
        "opening_hours", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb"),
    ))
    op.create_check_constraint("ck_business_profile_hours_array", "business_profiles",
                               "jsonb_typeof(opening_hours) = 'array'")


def downgrade() -> None:
    op.drop_constraint("ck_business_profile_hours_array", "business_profiles", type_="check")
    op.drop_column("business_profiles", "opening_hours")
