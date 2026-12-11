"""Public branch projection does not expose inventory or archived assignments."""
from datetime import UTC, datetime, time, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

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
    assert set(rows[0]) == {"name", "timezone", "next_appointment", "opening_hours", "public_address"}
    assert rows[0]["opening_hours"] == []
    assert rows[0]["name"] == "Centre & North" and rows[0]["timezone"] == "Asia/Kolkata"
    assert client.get(path, params={"name": "Centre & North"}).json() == rows
    assert client.get(path, params={"name": "Other business"}).json() == []
    assert [item["name"] for item in client.get(other_path).json()] == ["Other business"]

    patch = f"{BRANCHES}/{active}"
    hours = [{"weekday": 1, "opens_at": "10:00", "closes_at": "17:00"}]
    assert client.patch(patch, headers=other_owner, json={"expected_version": 1, "opening_hours": hours}).status_code == 404
    assert client.patch(patch, headers=owner, json={"expected_version": 1, "opening_hours": hours * 2}).status_code == 422
    assert client.patch(patch, headers=owner, json={"expected_version": 1, "opening_hours": None}).status_code == 422
    saved = client.patch(patch, headers=owner, json={"expected_version": 1, "opening_hours": hours})
    assert saved.status_code == 200, saved.text
    assert saved.json()["version"] == 2 and saved.json()["opening_hours"] == hours
    assert client.patch(patch, headers=owner, json={"expected_version": 1, "opening_hours": []}).status_code == 409
    public = client.get(path).json()
    assert public == [rows[0] | {"opening_hours": hours}]
    assert client.get(other_path).json()[0]["opening_hours"] == []
    assert client.get(path.replace("/branches", "/profile")).json()["opening_hours"] == []
    cleared = client.patch(patch, headers=owner, json={"expected_version": 2, "opening_hours": []})
    assert cleared.status_code == 200 and cleared.json()["version"] == 3
    assert client.get(path).json() == rows

    customer = login(client)
    confirmed = client.post("/api/v1/schedule/bookings", headers=customer | {"Idempotency-Key": str(uuid4())},
                            json={"slot_id": first})
    assert confirmed.status_code == 201, confirmed.text
    assert client.get(path).json() == []


def test_public_address_publish_clear_and_archive_require_explicit_authorized_changes(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    foreign, _ = setup(c)
    branch = _new_branch(c, owner, "Demo location")
    patch = f"{BRANCHES}/{branch}"
    public = f"/api/v1/businesses/{owner['X-Tenant-ID']}/branches"
    start = datetime.now(UTC) + timedelta(hours=3)
    slot = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": start.isoformat(), "published": True, "branch_id": branch,
    })
    assert slot.status_code == 201, slot.text
    assert c.get(public).json()[0]["public_address"] is None
    address = "Demo Plaza, Hanamkonda"
    payload = {"expected_version": 1, "public_address": address}
    assert c.patch(patch, json=payload).status_code == 401
    assert c.patch(patch, headers=foreign, json=payload).status_code == 404
    for invalid in (" ", "A" * 241, "Demo\nPlaza", "Demo\u2028Plaza", 123):
        assert c.patch(patch, headers=owner, json=payload | {"public_address": invalid}).status_code == 422
    confirmed = c.patch(patch, headers=owner, json=payload | {"public_address": f"  {address}  "})
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["public_address"] == address
    assert c.get(public, params={"name": "Demo location"}).json()[0]["public_address"] == address
    assert c.get(public.replace("/branches", "/profile")).json().get("public_address") is None
    assert c.patch(patch, headers=owner, json=payload | {"public_address": None}).status_code == 409
    changed = c.patch(patch, headers=owner, json={"expected_version": 2, "timezone": "UTC"})
    assert changed.status_code == 200 and changed.json()["public_address"] == address
    cleared = c.patch(patch, headers=owner, json={"expected_version": 3, "public_address": None})
    assert cleared.status_code == 200 and c.get(public).json()[0]["public_address"] is None
    assert c.patch(patch, headers=owner, json=payload | {"expected_version": 4}).status_code == 200
    archived = c.patch(patch, headers=owner, json={"expected_version": 5, "active": False})
    assert archived.status_code == 200 and archived.json()["public_address"] is None
    assert c.get(public).json() == []
    assert c.patch(patch, headers=owner, json=payload | {"expected_version": 6, "active": True}).status_code == 409
    reopened = c.patch(patch, headers=owner, json={"expected_version": 6, "active": True})
    assert reopened.status_code == 200 and c.get(public).json()[0]["public_address"] is None
    assert any(row["id"] == slot.json()["id"] and row["available"] for row in
               c.get("/api/v1/schedule/catalog", params={"tenant_id": owner["X-Tenant-ID"]}).json())


def test_branch_overnight_hours_do_not_override_business_local_catalog_closure(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    business_zone = ZoneInfo("Asia/Kolkata")
    branch_zone = ZoneInfo("America/Los_Angeles")
    owner, ids = setup(c, timezone=business_zone.key)
    tenant = owner["X-Tenant-ID"]
    branch_name = "Synthetic overnight branch"
    branch = c.post(BRANCHES, headers=owner, json={"name": branch_name, "timezone": branch_zone.key})
    assert branch.status_code == 201, branch.text
    branch_id = branch.json()["id"]
    day = datetime.now(business_zone).date() + timedelta(days=3)
    start = datetime.combine(day, time(0, 30), business_zone)
    local_start = start.astimezone(branch_zone)
    assert local_start.date() == start.astimezone(UTC).date() == day - timedelta(days=1)
    hours = [{"weekday": local_start.weekday(), "opens_at": "22:00", "closes_at": "02:00"}]
    saved = c.patch(f"{BRANCHES}/{branch_id}", headers=owner, json={
        "expected_version": 1, "opening_hours": hours,
    })
    assert saved.status_code == 200, saved.text

    def publish(offset: timedelta) -> str:
        response = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
            "starts_at": (start + offset).isoformat(), "published": True, "branch_id": branch_id,
        })
        assert response.status_code == 201, response.text
        return str(response.json()["id"])

    earliest = publish(timedelta())
    following = publish(timedelta(days=1))
    public = f"/api/v1/businesses/{tenant}/branches"

    def preview(expected: datetime) -> None:
        result = c.get(public, params={"name": branch_name})
        assert result.status_code == 200, result.text
        row, = result.json()
        assert row["timezone"] == branch_zone.key
        assert row["opening_hours"] == hours
        assert datetime.fromisoformat(row["next_appointment"]) == expected

    def catalog(**date_filter: str) -> list[str]:
        result = c.get("/api/v1/schedule/catalog", params={
            "tenant_id": tenant, "one_per_business": "true", "limit": 1, **date_filter,
        })
        assert result.status_code == 200, result.text
        return [row["id"] for row in result.json()]

    preview(start)
    assert catalog(visit_day=day.isoformat()) == [earliest]
    assert catalog(visit_day=local_start.date().isoformat()) == []
    assert catalog(day=day.isoformat()) == [earliest]
    closures = "/api/v1/schedule/appointment-closures"
    assert c.put(closures, headers=owner, json={"day": day.isoformat()}).status_code == 200
    preview(start + timedelta(days=1))
    assert catalog(visit_day=day.isoformat()) == []
    assert catalog() == [following]
    assert c.delete(f"{closures}/{day}", headers=owner).status_code == 200
    preview(start)
    assert catalog(visit_day=day.isoformat()) == [earliest]
