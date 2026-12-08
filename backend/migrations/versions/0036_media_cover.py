"""Keep one versioned approved cover publication pointer per tenant."""
import sqlalchemy as sa
from alembic import op

revision = "0036_media_cover"
down_revision = "0035_queue_grace_policy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "business_cover_publications",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), primary_key=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("media_id", sa.Uuid()),
        sa.Column("review_revision", sa.Integer()),
        sa.ForeignKeyConstraint(
            ["tenant_id", "media_id", "review_revision"],
            ["business_media_reviews.tenant_id", "business_media_reviews.media_id",
             "business_media_reviews.revision"],
            name="fk_business_cover_review",
        ),
        sa.CheckConstraint(
            "version > 0 AND ((media_id IS NULL AND review_revision IS NULL) OR "
            "(media_id IS NOT NULL AND review_revision IS NOT NULL AND review_revision = 1))",
            name="ck_business_cover_publication_pointer",
        ),
    )


def downgrade() -> None:
    op.drop_table("business_cover_publications")
