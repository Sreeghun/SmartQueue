"""Bounded ordered gallery publication for local test fixtures only."""

import sqlalchemy as sa
from alembic import op

revision = "0048_test_business_gallery"
down_revision = "0047_walk_in_rejoin_policy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "business_test_galleries",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), primary_key=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.CheckConstraint("version > 0", name="ck_business_test_gallery_version"),
    )
    op.create_table(
        "business_test_gallery_items",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("business_test_galleries.tenant_id"), primary_key=True),
        sa.Column("position", sa.Integer(), primary_key=True),
        sa.Column("media_id", sa.Uuid(), nullable=False),
        sa.Column("review_revision", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["tenant_id", "media_id", "review_revision"],
            ["business_media_reviews.tenant_id", "business_media_reviews.media_id", "business_media_reviews.revision"],
            name="fk_test_gallery_item_review",
        ),
        sa.UniqueConstraint("tenant_id", "media_id", name="uq_test_gallery_media"),
        sa.CheckConstraint("position BETWEEN 0 AND 5 AND review_revision = 1", name="ck_test_gallery_item"),
    )


def downgrade() -> None:
    op.drop_table("business_test_gallery_items")
    op.drop_table("business_test_galleries")
