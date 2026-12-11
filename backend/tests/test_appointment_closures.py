"""Appointment closures against the isolated PostgreSQL scheduling fixture."""
from datetime import UTC, datetime, time, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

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


def test_closure_blocks_previous_day_buffer_crossing_local_midnight(schedule_client: TestClient) -> None:
    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, ids = setup(c, timezone=zone.key)
    customer, retained_customer = login(c), login(c)
    day = datetime.now(zone).date() + timedelta(days=3)
    closed_day = day + timedelta(days=1)
    midnight = datetime.combine(closed_day, time.min, zone)
    assert midnight.astimezone(UTC).date() == day

    def make_slot(start: datetime, buffer: int, professional: str | None = None) -> dict:
        response = c.post(PATH + "/slots", headers=owner, json=ids | {
            "professional_id": professional or ids["professional_id"],
            "starts_at": start.isoformat(), "published": True, "buffer_min": buffer,
        })
        assert response.status_code == 201, response.text
        return response.json()

    retained_slot = make_slot(midnight + timedelta(minutes=20), 0)
    retained = c.post(PATH + "/bookings", headers=key(retained_customer), json={"slot_id": retained_slot["id"]})
    assert retained.status_code == 201, retained.text
    original = retained.json()
    exact = make_slot(midnight - timedelta(minutes=60), 30)
    second = c.post(PATH + "/professionals", headers=owner,
                    json={"name": "Second synthetic professional", "specialty": "Synthetic specialty"})
    assert second.status_code == 201, second.text
    crossing = make_slot(midnight - timedelta(minutes=30), 10, second.json()["id"])
    assert datetime.fromisoformat(exact["ends_at"]) == midnight
    assert datetime.fromisoformat(crossing["ends_at"]) == midnight + timedelta(minutes=10)

    def public_slots() -> set[str]:
        response = c.get(PATH + "/catalog", params={"tenant_id": owner["X-Tenant-ID"], "day": day})
        assert response.status_code == 200, response.text
        return {row["id"] for row in response.json()}

    def assert_retained() -> None:
        response = c.get(PATH + "/bookings", headers=retained_customer)
        assert response.status_code == 200, response.text
        [preserved] = response.json()
        assert preserved["status"] == "confirmed"
        assert (preserved["id"], preserved["slot"]["id"], preserved["version"]) == (
            original["id"], retained_slot["id"], original["version"],
        )

    assert public_slots() == {exact["id"], crossing["id"]}
    assert c.put(CLOSURES, headers=owner, json={"day": closed_day.isoformat()}).status_code == 200
    assert public_slots() == {exact["id"]}
    assert_retained()

    request_headers = key(customer)
    body = {"slot_id": crossing["id"]}
    blocked = c.post(PATH + "/bookings", headers=request_headers, json=body)
    assert blocked.status_code == 409 and blocked.json()["code"] == "SLOT_UNAVAILABLE"
    assert c.get(PATH + "/bookings", headers=customer).json() == []

    reopened = c.delete(f"{CLOSURES}/{closed_day}", headers=owner)
    assert reopened.status_code == 200 and reopened.json() == {"day": closed_day.isoformat(), "closed": False}
    assert public_slots() == {exact["id"], crossing["id"]}
    assert c.get(PATH + "/bookings", headers=customer).json() == []

    accepted = c.post(PATH + "/bookings", headers=request_headers, json=body)
    assert accepted.status_code == 201, accepted.text
    replay = c.post(PATH + "/bookings", headers=request_headers, json=body)
    assert replay.status_code == 201 and replay.json()["id"] == accepted.json()["id"]
    assert_retained()
