"""Record scoped explicit business photo review decisions."""
import sqlalchemy as sa
from alembic import op

revision = "0033_media_review"
down_revision = "0032_privileged_mfa"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_unique_constraint("uq_media_processing_receipt", "business_media_processing",
                                ["tenant_id", "media_id", "claim_id"])
    op.create_table(
        "business_media_reviews",
        sa.Column("tenant_id", sa.Uuid(), primary_key=True),
        sa.Column("media_id", sa.Uuid(), primary_key=True),
        sa.Column("revision", sa.Integer(), primary_key=True),
        sa.Column("claim_id", sa.Uuid(), nullable=False),
        sa.Column("reviewed_by", sa.Uuid(), nullable=False),
        sa.Column("decision", sa.String(8), nullable=False),
        sa.Column("artifact_sha256", sa.String(64), nullable=False),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["tenant_id", "media_id", "claim_id"],
            ["business_media_processing.tenant_id", "business_media_processing.media_id",
             "business_media_processing.claim_id"],
            name="fk_media_review_receipt",
        ),
        sa.ForeignKeyConstraint(["tenant_id", "reviewed_by"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"]),
        sa.CheckConstraint(
            "(revision = 1 AND decision IN ('approve', 'reject')) OR (revision = 2 AND decision = 'revoke')",
            name="ck_media_review_decision",
        ),
        sa.CheckConstraint("artifact_sha256 ~ '^[a-f0-9]{64}$'", name="ck_media_review_digest"),
    )


def downgrade() -> None:
    op.drop_table("business_media_reviews")
    op.drop_constraint("uq_media_processing_receipt", "business_media_processing", type_="unique")
