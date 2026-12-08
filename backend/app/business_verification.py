"""Private business verification request containing server-owned business details only."""

import sqlalchemy as sa

from app.models import Base

verification_requests = sa.Table(
    "business_verification_requests", Base.metadata,
    sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("tenants.id"), primary_key=True),
    sa.Column("requested_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
    sa.Column("submitted_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
    sa.Column("business_name", sa.String(160), nullable=False),
    sa.Column("business_slug", sa.String(100), nullable=False),
    sa.Column("business_category", sa.String(80), nullable=False),
)

# No public grant API; this table is provisioned only in isolated test fixtures.
verification_reviewers = sa.Table(
    "business_verification_test_reviewers", Base.metadata,
    sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), primary_key=True),
)
sa.Index(
    "ix_business_verification_submitted",
    verification_requests.c.submitted_at, verification_requests.c.tenant_id,
)
