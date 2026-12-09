from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from test_appointment_check_in import appointment, issue
from test_customer_reschedule import key, slot
from test_reschedule_proposals import offer
from test_schedule_api import login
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


def test_reception_check_in_preview_matches_customer_slot_timestamp(schedule_client: TestClient) -> None:
    c = schedule_client
    staff, _, customer, booking, path = appointment(c)
    credential = issue(c, customer, path)
    response = c.post("/api/v1/schedule/appointment-check-in/preview", headers=staff,
                      json={"code": credential["code"]})
    assert response.status_code == 200, response.text
    assert response.json()["starts_at"] == booking["slot"]["starts_at"]
    assert response.json()["starts_at"].endswith("Z")
    assert response.json()["timezone"] == booking["slot"]["timezone"]
    assert credential["expires_at"].endswith("Z")
    assert c.get("/api/v1/schedule/bookings", headers=customer).json()[0]["status"] == "confirmed"


def test_booking_deadline_and_proposal_expiry_have_stable_utc_wire_values(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="Asia/Kolkata")
    customer = login(c)
    start = (datetime.now(UTC) + timedelta(days=4)).replace(hour=20, minute=0, second=0, microsecond=0)
    original, target = (slot(c, owner, ids, start + timedelta(hours=i)) for i in range(2))
    deadline = start + timedelta(hours=4)
    india_deadline = deadline.astimezone(ZoneInfo("Asia/Kolkata")).isoformat()
    body = {"slot_id": original, "deadline": india_deadline}
    headers = key(customer)
    booked = c.post("/api/v1/schedule/bookings", headers=headers, json=body)
    assert booked.status_code == 201, booked.text
    requested = offer(c, owner, booked.json(), target)
    assert requested.status_code == 201, requested.text
    immediate = requested.json()
    listed = c.get("/api/v1/schedule/reschedule-proposals", headers=customer).json()[0]
    repeated = offer(c, owner, booked.json(), target).json()
    retried_booking = c.post("/api/v1/schedule/bookings", headers=headers, json=body).json()
    customer_booking = c.get("/api/v1/schedule/bookings", headers=customer).json()[0]
    for row in (booked.json(), immediate, listed, repeated, retried_booking, customer_booking):
        assert datetime.fromisoformat(row["deadline"]) == deadline
        assert row["deadline"].endswith("Z")
    assert immediate["expires_at"] == listed["expires_at"] == repeated["expires_at"]
    assert listed["expires_at"].endswith("Z")
    assert customer_booking["status"] == "confirmed"
    assert customer_booking["slot"]["id"] == original
