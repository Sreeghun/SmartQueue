"""Appointment closures against the isolated PostgreSQL scheduling fixture."""
from datetime import UTC, datetime, time, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from test_schedule_api import login, schedule_client as schedule_fixture, setup

schedule_client = schedule_fixture
PATH = "/api/v1/schedule"
CLOSURES = PATH + "/appointment-closures"


def key(headers: dict[str, str]) -> dict[str, str]:
    return headers | {"Idempotency-Key": uuid4().hex}


def test_closure_preserves_confirmations_and_blocks_new_capacity(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    foreign, foreign_ids = setup(c, timezone="UTC")
    customer, outsider = login(c), login(c)
    day = datetime.now(UTC).date() + timedelta(days=3)

    def make(headers: dict, slot_ids: dict, start: datetime, allocation: str = "appointment"):
        return c.post(PATH + "/slots", headers=headers, json=slot_ids | {
            "starts_at": start.isoformat(), "published": allocation == "appointment",
            "allocation": allocation, "buffer_min": 0,
        })

    start = datetime.combine(day, time(10), UTC)
    original = make(owner, ids, start).json()["id"]
    spare = make(owner, ids, start + timedelta(hours=1)).json()["id"]
    foreign_slot = make(foreign, foreign_ids, start).json()["id"]
    headers = key(customer)
    booked = c.post(PATH + "/bookings", headers=headers, json={"slot_id": original})
    assert booked.status_code == 201, booked.text
    body = {"day": day.isoformat()}
    assert c.put(CLOSURES, headers=outsider | {"X-Tenant-ID": owner["X-Tenant-ID"]}, json=body).status_code == 404
    assert c.put(CLOSURES, headers=owner, json=body).json() == body | {"closed": True}
    assert c.put(CLOSURES, headers=owner, json=body).status_code == 200
    assert c.get(CLOSURES, headers=owner).json() == {"days": [day.isoformat()], "timezone": "UTC"}
    assert c.get(CLOSURES, headers=foreign).json()["days"] == []
    visible = c.get(PATH + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": day}).json()
    assert visible == []
    other = c.get(PATH + "/catalog", params={"tenant_id": foreign["X-Tenant-ID"], "day": day}).json()
    assert [s["id"] for s in other] == [foreign_slot]
    assert c.post(PATH + "/bookings", headers=key(customer), json={"slot_id": spare}).json()["code"] == "SLOT_UNAVAILABLE"
    assert c.post(PATH + "/reception-bookings", headers=key(owner),
                  json={"slot_id": spare}).json()["code"] == "SLOT_UNAVAILABLE"
    assert c.post(PATH + "/bookings", headers=headers, json={"slot_id": original}).json()["id"] == booked.json()["id"]
    assert c.get(PATH + "/bookings", headers=customer).json()[0]["status"] == "confirmed"
    assert make(owner, ids, start + timedelta(hours=2)).json()["code"] == "APPOINTMENT_DATE_CLOSED"
    midnight = datetime.combine(day, time.min, UTC)
    assert make(owner, ids, midnight - timedelta(minutes=15)).status_code == 409
    assert make(owner, ids, midnight - timedelta(minutes=30)).status_code == 201
    assert make(owner, ids, start + timedelta(hours=3), "walk_in").status_code == 201
    assert c.post(PATH + "/slots/generate", headers=owner, json=ids | {
        "first_date": day.isoformat(), "last_date": day.isoformat(),
        "opens": "15:00", "closes": "16:00", "weekdays": [day.weekday()],
    }).json()["code"] == "APPOINTMENT_DATE_CLOSED"
    assert c.delete(f"{CLOSURES}/{day}", headers=owner).json()["closed"] is False
    assert c.post(PATH + "/bookings", headers=key(outsider), json={"slot_id": spare}).status_code == 201


def test_closure_blocks_offer_acceptance_and_rolling_appointment_generation(schedule_client: TestClient) -> None:
    from test_appointment_offers import OFFERS, _issue, _join, _slot
    from test_service_modes import _member

    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    manager = _member(c, owner, "manager")
    receptionist = _member(c, owner, "receptionist")
    customer = login(c)
    day = datetime.now(UTC).date() + timedelta(days=1)
    start = datetime.combine(day, time(10), UTC)
    existing = _slot(c, owner, ids, start)
    fresh = _slot(c, owner, ids, start + timedelta(hours=1))
    _join(c, customer, ids, start)
    issued = _issue(c, owner, existing)
    assert issued.status_code == 201, issued.text
    offer = issued.json()
    assert c.put(CLOSURES, headers=receptionist, json={"day": day.isoformat()}).status_code == 403
    assert c.put(CLOSURES, headers=manager, json={"day": day.isoformat()}).status_code == 200
    assert _issue(c, owner, fresh).json()["code"] == "SLOT_UNAVAILABLE"
    accept = f"{OFFERS}/{offer['id']}/accept"
    assert c.post(accept, headers=key(customer), json={"expected_version": offer["version"]}).json()["code"] == (
        "SLOT_UNAVAILABLE")
    assert c.get(PATH + "/bookings", headers=customer).json() == []
    rule = c.post(PATH + "/recurring", headers=owner, json=ids | {
        "first_date": day.isoformat(), "opens": "09:00", "closes": "10:00", "weekdays": list(range(7)),
        "buffer_min": 0, "walk_in_every": 0, "horizon_days": 7,
    })
    assert rule.status_code == 201, rule.text
    assert rule.json()["created"] == 10 and rule.json()["skipped_days"] == 1
    assert c.delete(f"{CLOSURES}/{day}", headers=manager).status_code == 200
    assert c.post(accept, headers=key(customer), json={"expected_version": offer["version"]}).status_code == 201
