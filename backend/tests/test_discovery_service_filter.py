"""Public service search through the PostgreSQL catalog endpoint."""
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from test_schedule_api import schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture


def test_service_search_filters_before_grouping_and_escapes_patterns(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    literal = c.post("/api/v1/services", headers=owner,
                     json={"name": "Cut%_plus", "duration_min": 30, "capacity": 1})
    wildcard_decoy = c.post("/api/v1/services", headers=owner,
                             json={"name": "CutQYplus", "duration_min": 30, "capacity": 1})
    assert literal.status_code == 201, literal.text
    assert wildcard_decoy.status_code == 201, wildcard_decoy.text
    start = datetime.now(UTC) + timedelta(days=1)
    created = []
    for i, service_id in enumerate((ids["service_id"], wildcard_decoy.json()["id"], literal.json()["id"])):
        result = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
            "service_id": service_id,
            "starts_at": (start + timedelta(hours=i)).isoformat(),
            "published": True,
        })
        assert result.status_code == 201, result.text
        created.append(result.json()["id"])

    url = "/api/v1/schedule/catalog"
    filters = {"limit": 1, "one_per_business": "true", "tenant_id": owner["X-Tenant-ID"]}
    expected = (("", created[0]), ("   ", created[0]), ("  cUT  ", created[1]), (" CuT%_ ", created[2]))
    for value, slot_id in expected:
        response = c.get(url, params=filters | {"service": value})
        assert response.status_code == 200, response.text
        assert [s["id"] for s in response.json()] == [slot_id]
    for unmatched in ("cut%z", "unknown"):
        assert c.get(url, params=filters | {"service": unmatched}).json() == []
    for invalid in (" " * 81, "\x00"):
        assert c.get(url, params=filters | {"service": invalid}).status_code == 422
