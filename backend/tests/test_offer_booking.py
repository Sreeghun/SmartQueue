"""Exercise waitlist offer reservations through the real scheduling API and PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response

from app import appointment_offers, schedule_api

from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
WAITLIST = "/api/v1/appointment-waitlist"
OFFERS = WAITLIST + "/offers"
SCHEDULE = "/api/v1/schedule"
BOOKINGS = SCHEDULE + "/bookings"


def _post(c: TestClient, path: str, actor: dict[str, str], payload: dict, key: str | None = None) -> Response:
    return c.post(path, headers=actor | {"Idempotency-Key": key or uuid4().hex}, json=payload)


def _published_slot(c: TestClient, owner: dict[str, str], ids: dict[str, str], start: datetime) -> str:
    slot = c.post(SCHEDULE + "/slots", headers=owner, json=ids | {
        "starts_at": start.isoformat(), "allocation": "appointment", "published": True, "buffer_min": 0,
    })
    assert slot.status_code == 201, slot.text
    return str(slot.json()["id"])


def _hold(c: TestClient, staff: dict[str, str], customer: dict[str, str], service_id: str,
          start: datetime, slot_id: str) -> dict:
    entry = c.post(WAITLIST, headers=customer, json={"service_id": service_id, "day": start.date().isoformat()})
    assert entry.status_code == 201, entry.text
    offer = _post(c, WAITLIST + "/staff/offers", staff, {"slot_id": slot_id})
    assert offer.status_code == 201, offer.text
    return offer.json()


def _catalog_ids(c: TestClient, owner: dict[str, str]) -> list[str]:
    result = c.get(SCHEDULE + "/catalog", params={"tenant_id": owner["X-Tenant-ID"]})
    assert result.status_code == 200, result.text
    return [slot["id"] for slot in result.json()]


def test_offer_accept_has_one_booking_for_concurrent_retries_and_keeps_a_live_hold_private(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    receptionist = _member(c, owner, "receptionist")
    customer, other_customer = login(c), login(c)
    start = datetime.now(UTC) + timedelta(hours=2)
    slot_id = _published_slot(c, owner, ids, start)
    assert _catalog_ids(c, owner) == [slot_id]

    offer = _hold(c, receptionist, customer, ids["service_id"], start, slot_id)
    assert _catalog_ids(c, owner) == []
    assert c.get(BOOKINGS, headers=customer).json() == []
    assert c.get(SCHEDULE + "/reception-bookings", headers=receptionist).json() == []
    for actor, path in ((customer, BOOKINGS), (other_customer, BOOKINGS),
                        (receptionist, SCHEDULE + "/reception-bookings")):
        held = _post(c, path, actor, {"slot_id": slot_id})
        assert (held.status_code, held.json().get("code")) == (409, "SLOT_UNAVAILABLE")

    accept_path = f"{OFFERS}/{offer['id']}/accept"
    payload = {"expected_version": offer["version"]}
    wrong = _post(c, accept_path, other_customer, payload)
    assert (wrong.status_code, wrong.json().get("code")) == (404, "RESOURCE_NOT_FOUND")
    stale = _post(c, accept_path, customer, {"expected_version": offer["version"] + 1})
    assert (stale.status_code, stale.json().get("code")) == (409, "STALE_VERSION")
    assert c.get(BOOKINGS, headers=customer).json() == []

    arrival = Barrier(3)
    key = uuid4().hex

    def accept(_: int) -> Response:
        arrival.wait(timeout=10)
        return _post(c, accept_path, customer, payload, key)

    with ThreadPoolExecutor(max_workers=3) as pool:
        replies = list(pool.map(accept, range(3)))
    assert [reply.status_code for reply in replies] == [201, 201, 201], [reply.text for reply in replies]
    booking = replies[0].json()
    assert booking["status"] == "confirmed" and booking["slot"]["id"] == slot_id
    assert booking["token_number"] > 0
    assert all(reply.json()["id"] == booking["id"] and reply.json()["token_number"] == booking["token_number"]
               for reply in replies)
    assert [row["id"] for row in c.get(BOOKINGS, headers=customer).json()] == [booking["id"]]
    assert c.get(BOOKINGS, headers=other_customer).json() == []
    assert c.get(OFFERS, headers=other_customer).json() == {"items": []}
    after = c.get(OFFERS, headers=customer)
    assert after.json()["items"] == [offer | {"status": "accepted", "version": offer["version"] + 1}]
    assert _catalog_ids(c, owner) == []

    changed = _post(c, accept_path, customer, {"expected_version": offer["version"] + 1}, key)
    assert (changed.status_code, changed.json().get("code")) == (409, "IDEMPOTENCY_CONFLICT")
    again = _post(c, accept_path, customer, payload)
    assert (again.status_code, again.json().get("code")) == (409, "OFFER_NOT_ACTIVE")


def test_exact_offer_expiry_releases_normal_booking_without_accept(schedule_client: TestClient,
                                                                 monkeypatch: pytest.MonkeyPatch) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    holder, ordinary_customer = login(c), login(c)
    start = datetime.now(UTC) + timedelta(hours=2)
    slot_id = _published_slot(c, owner, ids, start)
    offer = _hold(c, owner, holder, ids["service_id"], start, slot_id)
    expiry = datetime.fromisoformat(offer["expires_at"])

    class Clock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    Clock.stamp = expiry - timedelta(microseconds=1)
    monkeypatch.setattr(appointment_offers, "datetime", Clock)
    monkeypatch.setattr(schedule_api, "datetime", Clock)
    assert _catalog_ids(c, owner) == []

    Clock.stamp = expiry
    assert _catalog_ids(c, owner) == [slot_id]
    assert c.get(OFFERS, headers=holder).json()["items"][0]["status"] == "expired"
    attempt = _post(c, f"{OFFERS}/{offer['id']}/accept", holder, {"expected_version": offer["version"]})
    assert (attempt.status_code, attempt.json().get("code")) == (409, "OFFER_EXPIRED")
    assert c.get(BOOKINGS, headers=holder).json() == []
    ordinary = _post(c, BOOKINGS, ordinary_customer, {"slot_id": slot_id})
    assert ordinary.status_code == 201, ordinary.text
    assert ordinary.json()["status"] == "confirmed" and ordinary.json()["slot"]["id"] == slot_id
    assert len(c.get(BOOKINGS, headers=ordinary_customer).json()) == 1
    assert _catalog_ids(c, owner) == []


def test_queue_only_cutover_revokes_pending_offer_without_undoing_confirmed_booking(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    booked_customer, waiting_customer, next_customer = login(c), login(c), login(c)
    start = datetime.now(UTC) + timedelta(hours=2)
    booked_slot = _published_slot(c, owner, ids, start)
    offered_slot = _published_slot(c, owner, ids, start + timedelta(hours=1))
    booking_key = uuid4().hex
    booking = _post(c, BOOKINGS, booked_customer, {"slot_id": booked_slot}, booking_key)
    assert booking.status_code == 201, booking.text
    offer = _hold(c, owner, waiting_customer, ids["service_id"], start + timedelta(hours=1), offered_slot)
    assert _catalog_ids(c, owner) == []

    reserve = c.post(SCHEDULE + "/slots", headers=owner, json=ids | {
        "starts_at": (start + timedelta(hours=2)).isoformat(), "allocation": "walk_in",
        "published": False, "buffer_min": 0,
    })
    assert reserve.status_code == 201, reserve.text
    counter = _post(c, "/api/v1/queue/counters", owner, {"name": "Reception", "service_id": ids["service_id"]})
    assert counter.status_code == 201, counter.text
    owner_id = next(m["user_id"] for m in c.get("/api/v1/queue/counter-staff", headers=owner).json()
                    if m["role"] == "owner")
    assignment = c.put(f"/api/v1/queue/counters/{counter.json()['id']}/assignments/{owner_id}",
                       headers=owner, json={"assigned": True})
    assert assignment.status_code == 200, assignment.text

    mode_path = f"/api/v1/services/{ids['service_id']}/mode"
    switched = c.patch(mode_path, headers=owner, json={"expected_version": 1, "mode": "queue_only"})
    assert switched.status_code == 200, switched.text
    assert _catalog_ids(c, owner) == []
    revoked = offer | {"status": "revoked", "version": offer["version"] + 1}
    assert c.get(OFFERS, headers=waiting_customer).json() == {"items": [revoked]}
    assert c.get(BOOKINGS, headers=waiting_customer).json() == []
    assert c.get(BOOKINGS, headers=booked_customer).json() == [booking.json()]

    reopened = c.patch(mode_path, headers=owner, json={"expected_version": 2, "mode": "hybrid"})
    assert reopened.status_code == 200, reopened.text
    assert _catalog_ids(c, owner) == [offered_slot]
    rejected = _post(c, f"{OFFERS}/{offer['id']}/accept", waiting_customer, {
        "expected_version": revoked["version"],
    })
    assert (rejected.status_code, rejected.json().get("code")) == (409, "OFFER_NOT_ACTIVE"), rejected.text
    assert c.get(BOOKINGS, headers=waiting_customer).json() == []
    ordinary = _post(c, BOOKINGS, next_customer, {"slot_id": offered_slot})
    assert ordinary.status_code == 201 and ordinary.json()["slot"]["id"] == offered_slot, ordinary.text
    replay = _post(c, BOOKINGS, booked_customer, {"slot_id": booked_slot}, booking_key)
    assert replay.status_code == 201 and replay.json() == booking.json(), replay.text
