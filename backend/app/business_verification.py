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

# Separate append-only outcome for the fixture-only workflow. Never used for
# public profile badges or for granting/revoking business access.
verification_test_decisions = sa.Table(
    "business_verification_test_decisions", Base.metadata,
    sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("business_verification_requests.tenant_id"), primary_key=True),
    sa.Column("reviewed_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
    sa.Column("decision", sa.String(8), nullable=False),
    sa.Column("reason", sa.String(24), nullable=False),
    sa.Column("decided_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
    sa.CheckConstraint(
        "(decision = 'approved' AND reason = 'details_confirmed') OR "
        "(decision = 'rejected' AND reason IN ('details_mismatch', 'insufficient_evidence'))",
        name="ck_test_business_review_outcome",
    ),
)

# Accept synthetic, structured references only. Production documents and
# uploads deliberately have no representation in this table.
verification_test_evidence = sa.Table(
    "business_verification_test_evidence", Base.metadata,
    sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("business_verification_requests.tenant_id"), primary_key=True),
    sa.Column("submitted_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
    sa.Column("registry_reference", sa.String(13), nullable=False),
    sa.Column("submitted_at", sa.DateTime(timezone=True), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
    sa.CheckConstraint("registry_reference ~ '^TEST-[A-Z0-9]{8}$'", name="ck_test_business_evidence_reference"),
)
