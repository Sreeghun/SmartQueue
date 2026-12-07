"""Allow owner-invited counter operators without granting reception rights."""
import sqlalchemy as sa
from alembic import op

revision = "0015_counter_invitations"
down_revision = "0014_counter_dispatch"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_staff_invite_role", "staff_invitations", type_="check")
    op.create_check_constraint("ck_staff_invite_role", "staff_invitations",
                               "role IN ('manager', 'receptionist', 'counter_staff')")


def downgrade() -> None:
    if op.get_bind().execute(sa.text(
        "SELECT EXISTS (SELECT 1 FROM staff_invitations WHERE role = 'counter_staff')"
    )).scalar():
        raise RuntimeError("Counter operator invitation history must be preserved before downgrading.")
    op.drop_constraint("ck_staff_invite_role", "staff_invitations", type_="check")
    op.create_check_constraint("ck_staff_invite_role", "staff_invitations", "role IN ('manager', 'receptionist')")
