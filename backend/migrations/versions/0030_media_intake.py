"""Reserve and record tenant-private business media without publication."""
import sqlalchemy as sa
from alembic import op

revision = "0030_media_intake"
down_revision = "0029_booking_groups"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "business_media",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("uploaded_by", sa.Uuid(), nullable=False),
        sa.Column("object_id", sa.String(48), nullable=False),
        sa.Column("content_type", sa.String(16), nullable=False),
        sa.Column("purpose", sa.String(12), nullable=False),
        sa.Column("byte_count", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True)),
        sa.Column("source_sha256", sa.String(64)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(
            ["tenant_id", "uploaded_by"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"],
        ),
        sa.UniqueConstraint("object_id", name="uq_business_media_object_id"),
        sa.CheckConstraint("object_id ~ '^[a-f0-9]{48}$'", name="ck_business_media_object"),
        sa.CheckConstraint("content_type IN ('image/jpeg', 'image/png')", name="ck_business_media_type"),
        sa.CheckConstraint("purpose IN ('cover', 'gallery')", name="ck_business_media_purpose"),
        sa.CheckConstraint("byte_count BETWEEN 1 AND 2097152", name="ck_business_media_size"),
        sa.CheckConstraint(
            "(status = 'receiving' AND received_at IS NULL AND source_sha256 IS NULL) OR "
            "(status = 'quarantined' AND received_at IS NOT NULL AND source_sha256 IS NOT NULL "
            "AND source_sha256 ~ '^[a-f0-9]{64}$')",
            name="ck_business_media_state",
        ),
    )
    op.create_index("ix_business_media_tenant_created", "business_media", ["tenant_id", "created_at", "id"])
    op.create_table(
        "business_media_rate",
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), primary_key=True),
        sa.Column("window_started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.CheckConstraint("attempts BETWEEN 1 AND 12", name="ck_business_media_rate_attempts"),
    )


def downgrade() -> None:
    op.drop_table("business_media_rate")
    op.drop_index("ix_business_media_tenant_created", table_name="business_media")
    op.drop_table("business_media")
