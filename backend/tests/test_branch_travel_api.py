"""Real PostgreSQL coverage for versioned staff travel settings."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.branch_travel_policy import active_travel_routes
from app.models import Tenant, WorkspaceAudit
from test_booking_groups import GROUPS
from test_customer_reschedule import slot
from test_group_reschedule import group
from test_locations import BRANCHES, _branch
from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
TRAVEL = "/api/v1/branch-travel"


def settings(*, version: int = 0, origin: int = 1, destination: int = 1,
             minutes: int = 0, enabled: bool = True) -> dict[str, object]:
    return {
        "expected_version": version, "expected_origin_branch_version": origin,
        "expected_destination_branch_version": destination, "minutes": minutes, "enabled": enabled,
    }


def test_owner_manager_configure_directional_routes_and_audit_only_changes(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    manager = _member(c, owner, "manager")
    customer = login(c)
    area = datetime.now(UTC) + timedelta(days=2)
    original = group(c, customer, [slot(c, owner, ids, area), slot(c, owner, ids, area + timedelta(hours=1))])
    a, b, z = [_branch(c, owner, name)["id"] for name in ("Main", "Second", "Third")]
    path = f"{TRAVEL}/{a}/{b}"
    created = c.put(path, headers=owner, json=settings())
    assert created.status_code == 200 and created.headers["Cache-Control"] == "no-store", created.text
    route = created.json()
    assert route["version"] == 1 and route["state"] == "active" and route["minutes"] == 0
    assert c.put(path, headers=manager, json=settings(version=1)).json() == route
    assert c.put(f"{TRAVEL}/{a}/{z}", headers=manager, json=settings(minutes=35)).status_code == 200
    assert c.get(f"{TRAVEL}/{b}", headers=manager).json() == {"items": [], "next_destination": None}
    first = c.get(f"{TRAVEL}/{a}?limit=1", headers=manager)
    assert first.headers["Cache-Control"] == "no-store"
    second = c.get(f"{TRAVEL}/{a}?after_destination={first.json()['next_destination']}", headers=manager)
    assert {first.json()["items"][0]["destination_branch_id"],
            second.json()["items"][0]["destination_branch_id"]} == {b, z}
    disabled = c.put(path, headers=manager, json=settings(version=1, enabled=False))
    assert disabled.status_code == 200 and disabled.json()["state"] == "disabled", disabled.text
    assert c.get(f"{GROUPS}/{original['id']}", headers=customer).json() == original
    with Session(c.app.state.engine) as db:
        tenant = UUID(owner["X-Tenant-ID"])
        assert active_travel_routes(db, tenant, {UUID(a), UUID(b)}) == ()
        audits = list(db.scalars(select(WorkspaceAudit).where(
            WorkspaceAudit.tenant_id == tenant, WorkspaceAudit.action == "branch_travel_configured",
        )))
        assert len(audits) == 3
        detail = next(row.detail for row in audits if row.detail["destination_branch_id"] == b
                      and row.detail["before"] is not None)
        assert detail["before"] == {
            "version": 1, "minutes": 0, "enabled": True,
            "origin_branch_version": 1, "destination_branch_version": 1,
        }
        assert detail["after"] == {
            "version": 2, "minutes": 0, "enabled": False,
            "origin_branch_version": 1, "destination_branch_version": 1,
        }


def test_roles_and_foreign_branches_never_authorize_mutation(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _ = setup(c)
    foreign_owner, _ = setup(c)
    receptionist = _member(c, owner, "receptionist")
    a, b = [_branch(c, owner, name)["id"] for name in ("Main", "Annex")]
    foreign = _branch(c, foreign_owner, "Foreign")["id"]
    path = f"{TRAVEL}/{a}/{b}"
    assert c.put(path, json=settings()).status_code == 401
    assert c.get(f"{TRAVEL}/{a}", headers=receptionist).status_code == 403
    assert c.put(path, headers=receptionist, json=settings()).status_code == 403
    assert c.get(f"{TRAVEL}/{foreign}", headers=owner).status_code == 404
    for target in (f"{TRAVEL}/{foreign}/{a}", f"{TRAVEL}/{a}/{foreign}", f"{TRAVEL}/{a}/{uuid4()}"):
        assert c.put(target, headers=owner, json=settings()).status_code == 404
    assert c.put(path, headers=foreign_owner | {"X-Tenant-ID": owner["X-Tenant-ID"]}, json=settings()).status_code == 404
    with Session(c.app.state.engine) as db:
        tenant = db.get(Tenant, UUID(owner["X-Tenant-ID"]))
        assert tenant is not None
        tenant.status = "suspended"
        db.commit()
    assert c.put(path, headers=owner, json=settings()).status_code == 404


def test_archive_edit_and_reactivation_require_fresh_explicit_confirmation(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _ = setup(c)
    a, b = [_branch(c, owner, name)["id"] for name in ("Main", "Annex")]
    path = f"{TRAVEL}/{a}/{b}"
    assert c.put(path, headers=owner, json=settings(minutes=12)).status_code == 200
    archived = c.patch(f"{BRANCHES}/{a}", headers=owner, json={"expected_version": 1, "active": False})
    assert archived.status_code == 200, archived.text
    listed = c.get(f"{TRAVEL}/{a}", headers=owner).json()["items"][0]
    assert listed["state"] == "branch_inactive"
    assert c.put(path, headers=owner, json=settings(version=1, origin=2)).json()["code"] == "BRANCH_INACTIVE"
    restored = c.patch(f"{BRANCHES}/{a}", headers=owner, json={"expected_version": 2, "active": True})
    assert restored.status_code == 200, restored.text
    assert c.get(f"{TRAVEL}/{a}", headers=owner).json()["items"][0]["state"] == "needs_reconfirmation"
    independently_moved = c.patch(f"{BRANCHES}/{b}", headers=owner, json={"expected_version": 1, "timezone": "UTC"})
    assert independently_moved.status_code == 200, independently_moved.text
    assert c.put(path, headers=owner, json=settings(version=1, origin=3)).json()["code"] == "STALE_BRANCH_VERSION"
    reconfirmed = c.put(path, headers=owner, json=settings(version=1, origin=3, destination=2, minutes=12))
    assert reconfirmed.status_code == 200 and reconfirmed.json()["version"] == 2, reconfirmed.text
    assert reconfirmed.json()["state"] == "active"


def test_strict_validation_and_concurrent_optimistic_update(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _ = setup(c)
    a, b = [_branch(c, owner, name)["id"] for name in ("Main", "Annex")]
    path = f"{TRAVEL}/{a}/{b}"
    for invalid in [
        {"minutes": True}, {"minutes": "20"}, {"minutes": -1}, {"minutes": 1441}, {"expected_version": False},
        {"expected_origin_branch_version": 0}, {"enabled": "true"}, {"tenant_id": owner["X-Tenant-ID"]},
    ]:
        assert c.put(path, headers=owner, json=settings() | invalid).status_code == 422
    assert c.put(f"{TRAVEL}/{a}/{a}", headers=owner, json=settings()).status_code == 422
    assert c.put(path, headers=owner, json=settings(enabled=False)).status_code == 422
    assert c.put(path, headers=owner, json=settings()).status_code == 200

    def change(minutes: int) -> tuple[int, dict]:
        response = c.put(path, headers=owner, json=settings(version=1, minutes=minutes))
        return response.status_code, response.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(change, [20, 35]))
    assert sorted(status for status, _ in results) == [200, 409]
    assert next(body for status, body in results if status == 409)["code"] == "STALE_VERSION"


def test_disabling_and_reenabling_one_direction_preserves_the_reverse_route(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _ = setup(c)
    a, b = [_branch(c, owner, name)["id"] for name in ("Main", "Annex")]
    path, reverse_path = f"{TRAVEL}/{a}/{b}", f"{TRAVEL}/{b}/{a}"
    tenant = UUID(owner["X-Tenant-ID"])

    def active_minutes() -> dict[tuple[UUID, UUID], int]:
        with Session(c.app.state.engine) as db:
            return {
                (route.origin, route.destination): route.minutes
                for route in active_travel_routes(db, tenant, {UUID(a), UUID(b)})
            }

    outbound, inbound = (UUID(a), UUID(b)), (UUID(b), UUID(a))
    create_outbound = c.put(path, headers=owner, json=settings(minutes=12))
    create_inbound = c.put(reverse_path, headers=owner, json=settings(minutes=27))
    assert create_outbound.status_code == create_inbound.status_code == 200
    assert active_minutes() == {outbound: 12, inbound: 27}

    disabled = c.put(path, headers=owner, json=settings(version=1, minutes=12, enabled=False))
    assert disabled.status_code == 200, disabled.text
    assert disabled.json()["version"] == 2 and disabled.json()["state"] == "disabled"
    assert active_minutes() == {inbound: 27}
    assert c.get(f"{TRAVEL}/{b}", headers=owner).json()["items"] == [create_inbound.json()]

    stale_enable = c.put(path, headers=owner, json=settings(version=1, minutes=14))
    assert stale_enable.status_code == 409 and stale_enable.json()["code"] == "STALE_VERSION"
    assert active_minutes() == {inbound: 27}
    enabled = c.put(path, headers=owner, json=settings(version=2, minutes=14))
    assert enabled.status_code == 200, enabled.text
    assert enabled.json()["version"] == 3 and enabled.json()["state"] == "active"
    assert active_minutes() == {outbound: 14, inbound: 27}
    assert c.get(f"{TRAVEL}/{b}", headers=owner).json()["items"] == [create_inbound.json()]
