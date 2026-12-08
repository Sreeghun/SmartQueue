"""Allow withdrawn media to retain private bytes without remaining eligible."""

import sqlalchemy as sa
from alembic import op

revision = "0044_media_withdrawal"
down_revision = "0043_business_review"
branch_labels = None
depends_on = None

_RECEIVING = "(status = 'receiving' AND received_at IS NULL AND source_sha256 IS NULL)"
_RECEIVED = "AND received_at IS NOT NULL AND source_sha256 ~ '^[a-f0-9]{64}$' AND source_sha256 IS NOT NULL)"


def upgrade() -> None:
    op.drop_constraint("ck_business_media_state", "business_media", type_="check")
    op.create_check_constraint(
        "ck_business_media_state", "business_media",
        _RECEIVING + " OR (status IN ('quarantined', 'withdrawn') " + _RECEIVED,
    )


def downgrade() -> None:
    # Never silently restore previously withdrawn photos.
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM business_media WHERE status = 'withdrawn')")):
        raise RuntimeError("Cannot downgrade while withdrawn business media records exist.")
    op.drop_constraint("ck_business_media_state", "business_media", type_="check")
    op.create_check_constraint(
        "ck_business_media_state", "business_media",
        _RECEIVING + " OR (status = 'quarantined' " + _RECEIVED,
    )
