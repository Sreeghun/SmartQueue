from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from test_schedule_api import schedule_client as booking_fixture, setup

schedule_client = booking_fixture


def test_slot_write_and_catalog_use_the_same_utc_timestamp(schedule_client: TestClient) -> None:
    owner, ids = setup(schedule_client, timezone="Asia/Kolkata")
    start = (datetime.now(UTC) + timedelta(days=4)).replace(hour=20, minute=0, second=0, microsecond=0)
    response = schedule_client.post(
        "/api/v1/schedule/slots", headers=owner,
        json=ids | {"starts_at": start.isoformat(), "published": True, "buffer_min": 0},
    )
    assert response.status_code == 201, response.text
    created = response.json()
    local_day = start.astimezone(ZoneInfo("Asia/Kolkata")).date().isoformat()
    catalog = schedule_client.get("/api/v1/schedule/catalog", params={
        "tenant_id": owner["X-Tenant-ID"], "day": local_day,
    })
    assert catalog.status_code == 200, catalog.text
    read = next(row for row in catalog.json() if row["id"] == created["id"])
    fields = ("starts_at", "ends_at", "estimated_start", "estimated_finish", "upper_finish")
    for field in fields:
        assert datetime.fromisoformat(read[field]) == datetime.fromisoformat(created[field])
        assert read[field] == created[field]
        assert read[field].endswith("Z")
    assert datetime.fromisoformat(read["starts_at"]) == start
    assert read["timezone"] == "Asia/Kolkata"
