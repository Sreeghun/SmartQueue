"""Tenant-owned directed travel policy storage; not wired into checkout yet."""
from collections.abc import Set
from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, ForeignKeyConstraint, Index, select
from sqlalchemy.orm import Mapped, Session, aliased, mapped_column

from .group_booking_policy import BranchTravel
from .models import Base, BusinessBranch, Tenant

MAX_BRANCH_TRAVEL_MINUTES = 1440


class BusinessBranchTravel(Base):
    __tablename__ = "business_branch_travel"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "origin_branch_id"], ["business_branches.tenant_id", "business_branches.id"],
            name="fk_branch_travel_origin",
        ),
        ForeignKeyConstraint(
            ["tenant_id", "destination_branch_id"], ["business_branches.tenant_id", "business_branches.id"],
            name="fk_branch_travel_destination",
        ),
        CheckConstraint("origin_branch_id <> destination_branch_id", name="ck_branch_travel_distinct"),
        CheckConstraint("minutes >= 0 AND minutes <= 1440", name="ck_branch_travel_minutes"),
        CheckConstraint(
            "version > 0 AND origin_branch_version > 0 AND destination_branch_version > 0",
            name="ck_branch_travel_versions",
        ),
        Index("ix_branch_travel_destination", "tenant_id", "destination_branch_id"),
    )

    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"), primary_key=True)
    origin_branch_id: Mapped[UUID] = mapped_column(primary_key=True)
    destination_branch_id: Mapped[UUID] = mapped_column(primary_key=True)
    minutes: Mapped[int]
    enabled: Mapped[bool]
    version: Mapped[int]
    origin_branch_version: Mapped[int]
    destination_branch_version: Mapped[int]


def active_travel_routes(db: Session, tenant_id: UUID, branch_ids: Set[UUID]) -> tuple[BranchTravel, ...]:
    """Return only currently confirmed policy for needed branches within an active tenant.

    Mutation and authoritative scheduling callers still need to hold the existing tenant lock.
    A branch change invalidates snapshots; archiving/reactivating a branch cannot revive a route.
    """
    if len(branch_ids) < 2:
        return ()
    origin = aliased(BusinessBranch)
    destination = aliased(BusinessBranch)
    route = BusinessBranchTravel
    rows = db.execute(
        select(route.origin_branch_id, route.destination_branch_id, route.minutes).join(
            Tenant, (Tenant.id == route.tenant_id) & (Tenant.status == "active"),
        ).join(
            origin, (origin.tenant_id == route.tenant_id) & (origin.id == route.origin_branch_id)
            & (origin.version == route.origin_branch_version) & origin.active,
        ).join(
            destination, (destination.tenant_id == route.tenant_id) & (destination.id == route.destination_branch_id)
            & (destination.version == route.destination_branch_version) & destination.active,
        ).where(
            route.tenant_id == tenant_id, route.enabled,
            route.origin_branch_id.in_(branch_ids), route.destination_branch_id.in_(branch_ids),
        ).order_by(route.origin_branch_id, route.destination_branch_id),
    ).tuples()
    return tuple(BranchTravel(*row) for row in rows)
