"""PostgreSQL acceptance for advisory disruption tracking."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from test_appointment_recovery import _booking, _branch, _resource, _slot
from test_schedule_api import login, schedule_client as schedule_fixture, setup
from test_service_modes import _member

schedule_client = schedule_fixture
PATH = "/api/v1/schedule/disruptions"


def window(start: datetime, end: datetime) -> dict[str, str]:
    return {"start_at": start.isoformat(), "end_at": end.isoformat()}


def test_incident_tracks_impact_without_changing_bookings(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c)
    desk = _member(c, owner, "receptionist")
    customer = login(c)
    branch = _branch(c, owner, "Affected branch")
    other = _branch(c, owner, "Unaffected branch")
    equipment = _resource(c, owner, branch["id"], "Affected equipment")
    start = (datetime.now(UTC) + timedelta(days=2)).replace(second=0, microsecond=0)
    left = _slot(c, owner, fields | {"branch_id": branch["id"], "resource_id": equipment["id"]}, start)
    right = _slot(c, owner, fields | {"branch_id": other["id"]}, start + timedelta(hours=1))
    spare = _slot(c, owner, fields | {"branch_id": branch["id"]}, start + timedelta(hours=2))
    affected = _booking(c, customer, left)
    unaffected = _booking(c, login(c), right)

    for subject in [
        {"cause": "branch_closure", "branch_id": branch["id"]},
        {"cause": "staff_absence", "professional_id": fields["professional_id"]},
        {"cause": "equipment_failure", "branch_id": branch["id"], "resource_id": equipment["id"]},
    ]:
        ref = uuid4()
        url = f"{PATH}/{ref}"
        # The first booking overlaps, the second starts exactly at the exclusive end.
        body = subject | window(start + timedelta(minutes=1), start + timedelta(hours=1))
        assert c.put(url, headers=desk, json=body).status_code == 403
        got = c.put(url, headers=owner, json=body)
        assert got.status_code == 200, got.text
        assert got.json()["resolved_at"] is None
        assert got.json()["subject_label"]
        assert c.put(url, headers=owner, json=body).json() == got.json()
        conflict = c.put(url, headers=owner, json=body | {"end_at": (start + timedelta(hours=3)).isoformat()})
        assert conflict.status_code == 409, conflict.text
        impact = c.get(url + "/impact", headers=desk).json()
        assert not impact["has_more"]
        assert len(impact["appointments"]) == 1
        assert impact["appointments"][0]["booking_id"] == str(affected)
        assert set(impact["appointments"][0]) == {"booking_id", "starts_at", "ends_at"}
        assert unaffected != affected
        assert c.put(url + "/resolve", headers=desk).status_code == 403
        resolved = c.put(url + "/resolve", headers=owner)
        assert resolved.status_code == 200 and resolved.json()["resolved_at"]
        assert c.put(url + "/resolve", headers=owner).json() == resolved.json()
        assert c.put(url, headers=owner, json=body).json() == resolved.json()

    assert c.get(PATH, headers=owner).json() == {"items": [], "has_more": False}
    history = c.get(PATH, headers=desk, params={"include_resolved": "true", "limit": 2}).json()
    assert len(history["items"]) == 2 and history["has_more"]
    assert c.get("/api/v1/schedule/reschedule-proposals", headers=customer).json() == []
    receipt = c.get("/api/v1/schedule/bookings", headers=customer).json()[0]
    assert receipt["id"] == str(affected) and receipt["status"] == "confirmed"
    assert receipt["slot"]["id"] == str(left)
    assert _booking(c, login(c), spare) != affected


def test_incident_subject_validation_and_tenant_isolation(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c)
    foreign, other_fields = setup(c)
    manager = _member(c, owner, "manager")
    branch = _branch(c, owner, "Own branch")
    other = _branch(c, owner, "Own second branch")
    foreign_branch = _branch(c, foreign, "Another tenant")
    equipment = _resource(c, owner, other["id"], "Wrong branch equipment")
    start = datetime.now(UTC) + timedelta(days=1)
    times = window(start, start + timedelta(hours=2))
    url = f"{PATH}/{uuid4()}"
    closure = times | {"cause": "branch_closure", "branch_id": branch["id"]}

    assert c.put(url, headers=manager, json=closure | {"professional_id": fields["professional_id"]}).status_code == 422
    assert c.put(url, headers=manager, json=closure | {"branch_id": foreign_branch["id"]}).status_code == 404
    assert c.put(url, headers=manager, json=times | {"cause": "staff_absence",
                 "professional_id": other_fields["professional_id"]}).status_code == 404
    assert c.put(url, headers=manager, json=times | {"cause": "equipment_failure", "branch_id": branch["id"],
                 "resource_id": equipment["id"]}).status_code == 404
    bad = closure | window(start, start + timedelta(days=8))
    assert c.put(url, headers=manager, json=bad).status_code == 422
    assert c.put(url, headers=manager, json=closure | {"start_at": "2026-12-31T10:00:00"}).status_code == 422
    created = c.put(url, headers=manager, json=closure)
    assert created.status_code == 200, created.text
    assert c.get(PATH, headers=foreign).json()["items"] == []
    assert c.get(url + "/impact", headers=foreign).status_code == 404
    assert c.put(url + "/resolve", headers=foreign).status_code == 404
    assert c.get(PATH, headers=login(c) | {"X-Tenant-ID": owner["X-Tenant-ID"]}).status_code == 404


def test_concurrent_exact_replays_return_same_record(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, fields = setup(c)
    start = datetime.now(UTC) + timedelta(days=2)
    url = f"{PATH}/{uuid4()}"
    payload = {"cause": "staff_absence", "professional_id": fields["professional_id"]} | window(
        start, start + timedelta(hours=1),
    )
    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [pool.submit(c.put, url, headers=owner, json=payload) for _ in range(2)]
        writes = [future.result() for future in requests]
        assert [item.status_code for item in writes] == [200, 200]
        assert writes[0].json() == writes[1].json()
        requests = [pool.submit(c.put, url + "/resolve", headers=owner) for _ in range(2)]
        resolutions = [future.result() for future in requests]
        assert [item.status_code for item in resolutions] == [200, 200]
        assert resolutions[0].json() == resolutions[1].json()
    assert len(c.get(PATH, headers=owner, params={"include_resolved": "true"}).json()["items"]) == 1
