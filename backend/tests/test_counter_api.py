"""Counter configuration is tenant-scoped and never restores revoked assignments."""
from uuid import uuid4

from fastapi.testclient import TestClient

from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_counter_configuration_scope_and_revocation(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, resources = setup(c)
    other, other_resources = setup(c)
    outsider = login(c)
    tenant_id = owner["X-Tenant-ID"]
    path = "/api/v1/queue/counters"
    people = "/api/v1/queue/counter-staff"
    invite = "/api/v1/staff/invitations"
    label = {"name": "Desk A", "service_id": resources["service_id"]}

    def make_staff(role: str) -> tuple[dict[str, str], str, str]:
        address = f"qa+{uuid4().hex}@example.com"
        identity = {"channel": "email", "identifier": address}
        r = c.post(invite, headers=owner, json=identity | {"role": role})
        assert r.status_code == 201, r.text
        pending = r.json()["id"]
        challenge = c.post("/api/v1/auth/register", json=identity)
        assert challenge.status_code == 202, challenge.text
        verified = c.post("/api/v1/auth/verify-otp", json={
            "challenge_id": challenge.json()["challenge_id"], "code": "640625",
        })
        assert verified.status_code == 200, verified.text
        headers = {"Authorization": "Bearer " + verified.json()["access_token"], "X-Tenant-ID": tenant_id}
        accepted = c.post(f"/api/v1/account/invitations/{pending}/accept", headers=headers)
        assert accepted.status_code == 200, accepted.text
        member_id = next(row["user_id"] for row in c.get(people, headers=owner).json() if row["role"] == role)
        return headers, member_id, address

    assert c.get(path).status_code == 401
    wrong_tenant = outsider | {"X-Tenant-ID": tenant_id}
    assert c.get(path, headers=wrong_tenant).status_code == 404
    assert c.get(people, headers=wrong_tenant).status_code == 404
    assert c.post(path, headers=owner, json=label | {"service_id": other_resources["service_id"]}).status_code == 404
    assert c.post(path, headers=owner, json=label | {"name": "Desk​ A"}).status_code == 422
    r = c.post(path, headers=owner, json=label)
    assert r.status_code == 201, r.text
    counter = r.json()
    assert counter["assigned_user_ids"] == []
    assert c.post(path, headers=owner, json=label | {"name": " DESK a "}).status_code == 409
    assert c.get(path, headers=other).json() == []

    manager, _, _ = make_staff("manager")
    staff, staff_id, address = make_staff("receptionist")
    target = f"{path}/{counter['id']}/assignments/{staff_id}"
    assert c.get(path, headers=staff).status_code == 403
    assert c.put(target, headers=staff, json={"assigned": True}).status_code == 403
    assert c.put(target, headers=other, json={"assigned": True}).status_code == 404
    assert c.put(target, headers=manager, json={"assigned": "true"}).status_code == 422
    assert c.put(target, headers=manager, json={"assigned": True}).status_code == 200
    assert c.put(target, headers=manager, json={"assigned": True}).status_code == 200
    assert c.get(path, headers=owner).json()[0]["assigned_user_ids"] == [staff_id]
    audit = c.get("/api/v1/staff/audit", headers=owner).json()
    assert sum(row["action"] == "counter_assigned" for row in audit) == 1

    assert c.put(target, headers=manager, json={"assigned": False}).status_code == 200
    assert c.put(target, headers=manager, json={"assigned": False}).status_code == 200
    assert c.get(path, headers=owner).json()[0]["assigned_user_ids"] == []
    assert c.put(target, headers=manager, json={"assigned": True}).status_code == 200
    assert c.post(f"/api/v1/staff/members/{staff_id}/revoke", headers=owner).status_code == 200
    assert c.get(path, headers=owner).json()[0]["assigned_user_ids"] == []
    assert c.put(target, headers=manager, json={"assigned": True}).status_code == 404
    later = c.post(invite, headers=owner, json={"channel": "email", "identifier": address, "role": "receptionist"})
    assert later.status_code == 201, later.text
    assert c.post(f"/api/v1/account/invitations/{later.json()['id']}/accept", headers=staff).status_code == 200
    assert c.get(path, headers=owner).json()[0]["assigned_user_ids"] == []
    assert next(row for row in c.get(people, headers=manager).json() if row["user_id"] == staff_id)["role"] == "receptionist"
