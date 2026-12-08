"""Record tenant-bound private scan jobs and any sanitized derivatives."""
import sqlalchemy as sa
from alembic import op

revision = "0031_media_processing"
down_revision = "0030_media_intake"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_unique_constraint("uq_business_media_tenant_id", "business_media", ["tenant_id", "id"])
    op.create_table(
        "business_media_processing",
        sa.Column("media_id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("claim_id", sa.Uuid(), nullable=False),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("charged_bytes", sa.Integer(), nullable=False),
        sa.Column("artifact_object_id", sa.String(48), nullable=False),
        sa.Column("artifact_sha256", sa.String(64)),
        sa.Column("failure_reason", sa.String(24)),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["tenant_id", "media_id"], ["business_media.tenant_id", "business_media.id"],
            name="fk_media_processing_tenant_original",
        ),
        sa.UniqueConstraint("artifact_object_id", name="uq_media_processing_artifact"),
        sa.CheckConstraint("artifact_object_id ~ '^[a-f0-9]{48}$'", name="ck_media_processing_object"),
        sa.CheckConstraint("charged_bytes BETWEEN 0 AND 4194304", name="ck_media_processing_size"),
        sa.CheckConstraint(
            "(state = 'processing' AND charged_bytes = 4194304 AND completed_at IS NULL "
            "AND failure_reason IS NULL AND artifact_sha256 IS NULL) OR "
            "(state = 'ready' AND charged_bytes > 0 AND completed_at IS NOT NULL "
            "AND failure_reason IS NULL AND artifact_sha256 IS NOT NULL "
            "AND artifact_sha256 ~ '^[a-f0-9]{64}$') OR "
            "(state IN ('failed', 'rejected') AND completed_at IS NOT NULL AND artifact_sha256 IS NULL "
            "AND failure_reason IS NOT NULL AND ((state = 'rejected' AND failure_reason = 'malware_detected' "
            "AND charged_bytes = 0) OR (state = 'failed' AND ((failure_reason = 'storage_uncertain' "
            "AND charged_bytes = 4194304) OR (failure_reason IN ('scanner_unavailable', 'source_integrity', "
            "'image_rejected') AND charged_bytes = 0)))))",
            name="ck_media_processing_state",
        ),
    )


def downgrade() -> None:
    op.drop_table("business_media_processing")
    op.drop_constraint("uq_business_media_tenant_id", "business_media", type_="unique")
