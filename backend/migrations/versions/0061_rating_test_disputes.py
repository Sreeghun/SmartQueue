"""Private, test-only moderation reports tied to a numeric rating version."""
import sqlalchemy as sa
from alembic import op

revision = "0061_rating_test_disputes"
down_revision = "0060_auto_walk_in_policy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "rating_test_disputes",
        sa.Column("review_ref", sa.Uuid(), sa.ForeignKey("verified_ratings.review_ref"), primary_key=True),
        sa.Column("rating_version", sa.BigInteger(), primary_key=True),
        sa.Column("stars", sa.Integer(), nullable=False),
        sa.Column("reason", sa.String(24), nullable=False),
        sa.Column("filed_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("disposition", sa.String(12)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("decided_at", sa.DateTime(timezone=True)),
        sa.Column("decided_by", sa.Uuid(), sa.ForeignKey("users.id")),
        sa.CheckConstraint("rating_version > 0 AND stars BETWEEN 1 AND 5", name="ck_rating_dispute_snapshot"),
        sa.CheckConstraint("reason IN ('eligibility_concern','integrity_concern')", name="ck_rating_dispute_reason"),
        sa.CheckConstraint(
            "(disposition IS NULL AND decided_at IS NULL AND decided_by IS NULL) OR "
            "(disposition IS NOT NULL AND disposition IN ('dismissed','hidden','superseded') "
            "AND decided_at IS NOT NULL AND decided_by IS NOT NULL)", name="ck_rating_dispute_resolution",
        ),
    )
    op.create_index("ix_open_rating_disputes", "rating_test_disputes", ["created_at", "review_ref", "rating_version"],
                    postgresql_where=sa.text("disposition IS NULL"))


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM rating_test_disputes)")):
        raise RuntimeError("Cannot discard rating dispute history.")
    op.drop_table("rating_test_disputes")
