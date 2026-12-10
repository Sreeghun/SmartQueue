"""Store explicitly published branch address text separately from private inventory."""
from alembic import op
import sqlalchemy as sa

revision = "0070_public_branch_address"
down_revision = "0069_appointment_offer_history"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("business_branches", sa.Column("public_address", sa.String(240), nullable=True))
    op.create_check_constraint("ck_business_branch_public_address", "business_branches",
                               "public_address IS NULL OR length(trim(public_address)) > 0")


def downgrade() -> None:
    op.drop_constraint("ck_business_branch_public_address", "business_branches", type_="check")
    op.drop_column("business_branches", "public_address")
