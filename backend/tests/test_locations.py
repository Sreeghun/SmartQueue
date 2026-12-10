"""Real PostgreSQL checks for branch/resource inventory isolation and archive invariants."""
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import BusinessResource

from test_schedule_api import schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
BRANCHES = "/api/v1/branches"
RESOURCES = "/api/v1/resources"


def _branch(c: TestClient, headers: dict[str, str], name: str) -> dict:
    created = c.post(BRANCHES, headers=headers, json={"name": name, "timezone": "Asia/Kolkata"})
    assert created.status_code == 201, created.text
    return created.json()


def _resource(c: TestClient, headers: dict[str, str], branch_id: str, name: str) -> dict:
    created = c.post(RESOURCES, headers=headers, json={"branch_id": branch_id, "name": name, "kind": "Service chair"})
    assert created.status_code == 201, created.text
    return created.json()


def test_inventory_roles_pagination_and_composite_tenant_scope(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, _ = setup(c)
    other, _ = setup(c)
    manager = _member(c, owner, "manager")
    receptionist = _member(c, owner, "receptionist")
    assert c.get(BRANCHES).status_code == 401
    for path in (BRANCHES, RESOURCES):
        assert c.get(path, headers=receptionist).status_code == 403
    assert c.post(BRANCHES, headers=owner, json={"name": "Main", "timezone": "Invalid/Zone"}).status_code == 422
    assert c.post(BRANCHES, headers=owner, json={"name": "Bad\u0000name", "timezone": "UTC"}).status_code == 422
    first = _branch(c, owner, "   Main Branch   ")
    second = _branch(c, manager, "East branch")
    assert set(first) == {"id", "name", "timezone", "active", "version", "opening_hours", "public_address"}
    assert first["name"] == "Main Branch" and first["active"] and first["version"] == 1
    duplicate = c.post(BRANCHES, headers=owner, json={"name": "ｍＡＩＮ  ＢＲＡＮＣＨ".replace("  ", " "), "timezone": "UTC"})
    assert duplicate.status_code == 409 and duplicate.json()["code"] == "LOCATION_NAME_CONFLICT"
    foreign_branch = _branch(c, other, "Main Branch")
    p1 = c.get(BRANCHES, headers=owner, params={"limit": 1}).json()
    p2 = c.get(BRANCHES, headers=owner, params={"limit": 1, "cursor": p1["next_cursor"]}).json()
    assert {p1["items"][0]["id"], p2["items"][0]["id"]} == {first["id"], second["id"]}
    assert p2["next_cursor"] is None
    assert c.get(BRANCHES, headers=other, params={"cursor": p1["next_cursor"]}).status_code == 422
    assert c.get(BRANCHES, headers=manager, params={"cursor": p1["next_cursor"]}).status_code == 422
    assert c.get(RESOURCES, headers=owner, params={"cursor": p1["next_cursor"]}).status_code == 422
    assert c.patch(BRANCHES + "/" + first["id"], headers=other,
                   json={"expected_version": 1, "timezone": "UTC"}).status_code == 404
    assert c.get(RESOURCES, headers=owner, params={"branch_id": foreign_branch["id"]}).status_code == 404
    cross = c.post(RESOURCES, headers=owner, json={
        "branch_id": foreign_branch["id"], "name": "Desk", "kind": "Service desk",
    })
    assert cross.status_code == 404
    with Session(c.app.state.engine) as db, pytest.raises(IntegrityError):
        db.add(BusinessResource(id=uuid4(), tenant_id=UUID(owner["X-Tenant-ID"]),
                                branch_id=UUID(foreign_branch["id"]), name="Desk", name_key="desk", kind="workstation"))
        db.flush()

    resource = _resource(c, manager, first["id"], "Chair 1")
    assert set(resource) == {"id", "name", "kind", "branch_id", "active", "version"}
    _resource(c, owner, first["id"], "Chair 2")
    elsewhere = _resource(c, owner, second["id"], "Chair 1")
    resource_page = c.get(RESOURCES, headers=owner, params={"branch_id": first["id"], "limit": 1})
    assert resource_page.status_code == 200, resource_page.text
    cursor = resource_page.json()["next_cursor"]
    assert cursor is not None and resource_page.json()["items"][0]["id"] != elsewhere["id"]
    assert c.get(RESOURCES, headers=owner, params={"branch_id": second["id"], "cursor": cursor}).status_code == 422
    assert c.patch(RESOURCES + "/" + resource["id"], headers=other,
                   json={"expected_version": 1, "active": False}).status_code == 404


def test_inventory_locking_and_archive_never_leave_active_resource_in_inactive_branch(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, _ = setup(c)
    branch = _branch(c, owner, "West")
    branch_path = BRANCHES + "/" + branch["id"]
    resource = _resource(c, owner, branch["id"], "Room 1")
    resource_path = RESOURCES + "/" + resource["id"]
    assert c.patch(resource_path, headers=owner, json={"expected_version": 1, "branch_id": branch["id"]}).status_code == 422
    assert c.patch(resource_path, headers=owner, json={"expected_version": 1, "name": None}).status_code == 422
    assert c.patch(resource_path, headers=owner, json={"expected_version": 1}).status_code == 422
    blocked = c.patch(branch_path, headers=owner, json={"expected_version": 1, "active": False})
    assert blocked.status_code == 409 and blocked.json()["code"] == "BRANCH_HAS_ACTIVE_RESOURCES"
    no_change = c.patch(resource_path, headers=owner, json={"expected_version": 1, "kind": resource["kind"]})
    assert no_change.json() == resource
    with ThreadPoolExecutor(max_workers=2) as pool:
        winners = list(pool.map(lambda label: c.patch(resource_path, headers=owner,
            json={"expected_version": 1, "active": False, "kind": label}), ["Equipment", "Consult room"]))
    assert sorted(r.status_code for r in winners) == [200, 409]
    assert next(r for r in winners if r.status_code == 409).json()["code"] == "STALE_VERSION"

    def disable():
        return c.patch(branch_path, headers=owner, json={"expected_version": 1, "active": False})

    def restore():
        return c.patch(resource_path, headers=owner, json={"expected_version": 2, "active": True})

    with ThreadPoolExecutor(max_workers=2) as pool:
        left, right = pool.submit(disable), pool.submit(restore)
        disabled, restored = left.result(), right.result()
    assert sorted([disabled.status_code, restored.status_code]) == [200, 409]
    if restored.status_code == 200:
        assert disabled.json()["code"] == "BRANCH_HAS_ACTIVE_RESOURCES"
        assert c.patch(resource_path, headers=owner, json={"expected_version": 3, "active": False}).status_code == 200
        assert disable().status_code == 200
    else:
        assert restored.json()["code"] == "BRANCH_INACTIVE"
    create = c.post(RESOURCES, headers=owner,
                    json={"branch_id": branch["id"], "name": "Room 2", "kind": "Room"})
    assert create.status_code == 409 and create.json()["code"] == "BRANCH_INACTIVE"
    assert c.patch(branch_path, headers=owner, json={"expected_version": 2, "active": True}).status_code == 200
    audit = c.get("/api/v1/staff/audit", headers=owner).json()
    assert {"branch_created", "branch_updated", "resource_created", "resource_updated"} <= {r["action"] for r in audit}
