"""Public branch projection does not expose inventory or archived assignments."""
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture
BRANCHES = "/api/v1/branches"
RESOURCES = "/api/v1/resources"


def _new_branch(client: TestClient, headers: dict[str, str], name: str) -> str:
    created = client.post(BRANCHES, headers=headers, json={"name": name, "timezone": "Asia/Kolkata"})
    assert created.status_code == 201, created.text
    return str(created.json()["id"])


def test_public_branches_are_tenant_scoped_and_require_active_published_capacity(schedule_client: TestClient) -> None:
    client = schedule_client
    owner, ids = setup(client)
    other_owner, other_ids = setup(client)
    path = f"/api/v1/businesses/{owner['X-Tenant-ID']}/branches"
    other_path = f"/api/v1/businesses/{other_owner['X-Tenant-ID']}/branches"
    active = _new_branch(client, owner, "Centre & North")
    archived = _new_branch(client, owner, "Former location")
    unpublished = _new_branch(client, owner, "Not published")
    equipment = _new_branch(client, owner, "Unstaffed equipment")
    foreign = _new_branch(client, other_owner, "Other business")
    resource = client.post(RESOURCES, headers=owner, json={"name": "Demo room", "kind": "Room", "branch_id": equipment})
    assert resource.status_code == 201, resource.text
    resource_id = str(resource.json()["id"])

    def slot(
        headers: dict[str, str], refs: dict[str, str], branch_id: str,
        hour: int, *, published: bool = True, resource_id: str | None = None,
    ) -> str:
        starts_at = datetime.now(UTC) + timedelta(hours=hour)
        created = client.post("/api/v1/schedule/slots", headers=headers, json=refs | {
            "starts_at": starts_at.isoformat(), "published": published, "branch_id": branch_id,
            "resource_id": resource_id, "buffer_min": 0,
        })
        assert created.status_code == 201, created.text
        return str(created.json()["id"])

    first = slot(owner, ids, active, 2)
    slot(owner, ids, archived, 3)
    slot(owner, ids, unpublished, 4, published=False)
    slot(owner, ids, equipment, 5, resource_id=resource_id)
    slot(other_owner, other_ids, foreign, 2)
    assert client.patch(f"{BRANCHES}/{archived}", headers=owner, json={
        "expected_version": 1, "active": False,
    }).status_code == 200
    assert client.patch(f"{RESOURCES}/{resource_id}", headers=owner, json={
        "expected_version": 1, "active": False,
    }).status_code == 200

    visible = client.get(path)
    assert visible.status_code == 200, visible.text
    rows = visible.json()
    assert len(rows) == 1
    assert set(rows[0]) == {"name", "timezone", "next_appointment"}
    assert rows[0]["name"] == "Centre & North" and rows[0]["timezone"] == "Asia/Kolkata"
    assert client.get(path, params={"name": "Centre & North"}).json() == rows
    assert client.get(path, params={"name": "Other business"}).json() == []
    assert [item["name"] for item in client.get(other_path).json()] == ["Other business"]

    customer = login(client)
    confirmed = client.post("/api/v1/schedule/bookings", headers=customer | {"Idempotency-Key": str(uuid4())},
                            json={"slot_id": first})
    assert confirmed.status_code == 201, confirmed.text
    assert client.get(path).json() == []
