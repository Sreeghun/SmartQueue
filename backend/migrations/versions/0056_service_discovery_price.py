"""Add optional informational service prices, in integer paise."""

import sqlalchemy as sa
from alembic import op

revision = "0056_service_discovery_price"
down_revision = "0055_live_queue_priority"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("services", sa.Column("price_minor", sa.Integer(), nullable=True))
    op.add_column("services", sa.Column("price_version", sa.Integer(), nullable=False, server_default="1"))
    op.create_check_constraint("ck_services_price_minor", "services", "price_minor BETWEEN 0 AND 100000000")
    op.create_check_constraint("ck_services_price_version", "services", "price_version > 0")


def downgrade() -> None:
    if op.get_bind().scalar(sa.text(
        "SELECT EXISTS (SELECT 1 FROM services WHERE price_minor IS NOT NULL OR price_version > 1)"
    )):
        raise RuntimeError("Cannot discard service pricing data.")
    op.drop_constraint("ck_services_price_version", "services", type_="check")
    op.drop_constraint("ck_services_price_minor", "services", type_="check")
    op.drop_column("services", "price_version")
    op.drop_column("services", "price_minor")
