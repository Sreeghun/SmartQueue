"""Private, reversible rating moderation for isolated testing."""

import sqlalchemy as sa
from alembic import op

revision = "0057_rating_moderation"
down_revision = "0056_service_discovery_price"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("verified_ratings", sa.Column(
        "review_ref", sa.Uuid(), nullable=False, server_default=sa.text("gen_random_uuid()"),
    ))
    op.create_unique_constraint("uq_verified_rating_review_ref", "verified_ratings", ["review_ref"])
    op.add_column("verified_ratings", sa.Column(
        "hidden", sa.Boolean(), nullable=False, server_default=sa.false(),
    ))
    op.add_column("verified_ratings", sa.Column(
        "review_version", sa.BigInteger(), nullable=False, server_default="1",
    ))
    op.create_check_constraint("ck_verified_rating_version", "verified_ratings", "review_version > 0")
    op.create_table(
        "rating_test_reviewers",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), primary_key=True),
    )
    op.create_table(
        "rating_test_moderation_events",
        sa.Column("review_ref", sa.Uuid(), sa.ForeignKey("verified_ratings.review_ref"), primary_key=True),
        sa.Column("version", sa.BigInteger(), primary_key=True),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("hidden", sa.Boolean(), nullable=False),
        sa.Column("reason", sa.String(32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text(
        "SELECT EXISTS (SELECT 1 FROM rating_test_moderation_events) "
        "OR EXISTS (SELECT 1 FROM rating_test_reviewers) "
        "OR EXISTS (SELECT 1 FROM verified_ratings WHERE hidden)"
    )):
        raise RuntimeError("Cannot discard rating moderation history or grants.")
    op.drop_table("rating_test_moderation_events")
    op.drop_table("rating_test_reviewers")
    op.drop_constraint("ck_verified_rating_version", "verified_ratings", type_="check")
    op.drop_column("verified_ratings", "review_version")
    op.drop_column("verified_ratings", "hidden")
    op.drop_constraint("uq_verified_rating_review_ref", "verified_ratings", type_="unique")
    op.drop_column("verified_ratings", "review_ref")
