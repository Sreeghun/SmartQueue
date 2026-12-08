"""Tenant, direction, and version invariants for dormant travel policy storage."""
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.branch_travel_policy import BusinessBranchTravel, active_travel_routes
from app.group_booking_policy import BranchTravel
from app.models import Tenant
from test_locations import BRANCHES, _branch
from test_schedule_api import schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_travel_directions_require_current_active_branch_versions(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _ = setup(c)
    other, _ = setup(c)
    tenant = UUID(owner["X-Tenant-ID"])
    other_tenant = UUID(other["X-Tenant-ID"])
    a = UUID(_branch(c, owner, "Origin")["id"])
    b = UUID(_branch(c, owner, "Destination")["id"])
    foreign = UUID(_branch(c, other, "Elsewhere")["id"])
    with Session(c.app.state.engine) as db:
        assert active_travel_routes(db, tenant, {a, b}) == ()
        db.add(BusinessBranchTravel(
            tenant_id=tenant, origin_branch_id=a, destination_branch_id=b, minutes=0, enabled=True,
            version=1, origin_branch_version=1, destination_branch_version=1,
        ))
        db.commit()
        assert active_travel_routes(db, tenant, {a, b, foreign}) == (BranchTravel(a, b, 0),)
        assert active_travel_routes(db, tenant, {a}) == ()
        assert active_travel_routes(db, other_tenant, {a, b, foreign}) == ()
    for expected_version, changes in [(1, {"name": "Updated destination"}),
                                      (2, {"active": False}), (3, {"active": True})]:
        result = c.patch(f"{BRANCHES}/{b}", headers=owner, json={"expected_version": expected_version} | changes)
        assert result.status_code == 200 and result.json()["version"] == expected_version + 1, result.text
        with Session(c.app.state.engine) as db:
            assert active_travel_routes(db, tenant, {a, b}) == ()
    with Session(c.app.state.engine) as db:
        route = db.get(BusinessBranchTravel, (tenant, a, b))
        assert route is not None and route.destination_branch_version == 1  # No implicit refresh.
        route.destination_branch_version, route.version, route.minutes = 4, 2, 20
        db.commit()
        assert active_travel_routes(db, tenant, {a, b}) == (BranchTravel(a, b, 20),)
        route.enabled, route.version = False, 3
        db.commit()
        assert active_travel_routes(db, tenant, {a, b}) == ()
        route.enabled, route.version = True, 4
        business = db.get(Tenant, tenant)
        assert business is not None
        business.status = "suspended"
        db.commit()
        assert active_travel_routes(db, tenant, {a, b}) == ()


def test_database_rejects_cross_tenant_routes_invalid_minutes_and_duplicates(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _ = setup(c)
    other, _ = setup(c)
    tenant = UUID(owner["X-Tenant-ID"])
    a = UUID(_branch(c, owner, "Near")["id"])
    b = UUID(_branch(c, owner, "Far")["id"])
    foreign = UUID(_branch(c, other, "Unrelated")["id"])
    with Session(c.app.state.engine) as db:
        for origin, destination, minutes, version in [
            (a, foreign, 10, 1), (foreign, b, 10, 1), (a, a, 0, 1), (a, b, -1, 1),
            (a, b, 1441, 1), (a, b, 10, 0), (a, b, None, 1),
        ]:
            db.add(BusinessBranchTravel(
                tenant_id=tenant, origin_branch_id=origin, destination_branch_id=destination,
                minutes=minutes, version=version, enabled=True,
                origin_branch_version=1, destination_branch_version=1,
            ))
            with pytest.raises(IntegrityError):
                db.flush()
            db.rollback()
        for origin, destination, minutes in [(a, b, 1440), (b, a, 5)]:
            db.add(BusinessBranchTravel(
                tenant_id=tenant, origin_branch_id=origin, destination_branch_id=destination,
                minutes=minutes, version=1, enabled=True, origin_branch_version=1, destination_branch_version=1,
            ))
        db.commit()
        assert set(active_travel_routes(db, tenant, {a, b})) == (  # Asymmetric directions coexist.
            {BranchTravel(a, b, 1440), BranchTravel(b, a, 5)})
        db.add(BusinessBranchTravel(
            tenant_id=tenant, origin_branch_id=a, destination_branch_id=b, minutes=0, version=1, enabled=True,
            origin_branch_version=1, destination_branch_version=1,
        ))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()
