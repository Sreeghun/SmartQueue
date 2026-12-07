"""Persist the last issued booking token per tenant."""

import sqlalchemy as sa
from alembic import op

revision = "0005_booking_token_counter"
down_revision = "0004_booking_tokens"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "tenants",
        sa.Column("last_booking_token", sa.BigInteger(), nullable=False, server_default="0"),
    )
    op.execute("""
        UPDATE tenants AS tenant
        SET last_booking_token = issued.last_number
        FROM (
            SELECT tenant_id, max(token_number) AS last_number
            FROM schedule_bookings
            GROUP BY tenant_id
        ) AS issued
        WHERE issued.tenant_id = tenant.id
    """)


def downgrade() -> None:
    op.drop_column("tenants", "last_booking_token")
