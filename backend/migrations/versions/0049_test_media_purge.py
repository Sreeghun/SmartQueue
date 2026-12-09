"""Store durable, test-only withdrawn-photo purge receipts."""

import sqlalchemy as sa
from alembic import op

revision = "0049_test_media_purge"
down_revision = "0048_test_business_gallery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "business_test_media_purges",
        sa.Column("tenant_id", sa.Uuid(), primary_key=True),
        sa.Column("media_id", sa.Uuid(), primary_key=True),
        sa.Column("source_root", sa.String(90), nullable=False),
        sa.Column("output_root", sa.String(90), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["tenant_id", "media_id"], ["business_media.tenant_id", "business_media.id"],
            name="fk_test_media_purge_original",
        ),
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM business_test_media_purges)")):
        raise RuntimeError("Cannot discard media purge receipts.")
    op.drop_table("business_test_media_purges")
