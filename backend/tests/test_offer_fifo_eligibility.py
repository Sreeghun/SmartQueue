"""FIFO skips known booking conflicts; acceptance still serializes new conflicts."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from uuid import uuid4

from fastapi.testclient import TestClient

from test_offer_booking import BOOKINGS, OFFERS, _hold, _post, _published_slot
from test_schedule_api import login, schedule_client as booking_fixture, setup

schedule_client = booking_fixture
WAITLIST = "/api/v1/appointment-waitlist"


def test_fifo_skips_overlap_and_full_account_before_issuing(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    other, other_ids = setup(c, timezone="UTC")
    overlap, full, eligible = login(c), login(c), login(c)
    start = datetime.now(UTC) + timedelta(hours=2)
    offered_slot = _published_slot(c, owner, ids, start)
    overlap_slot = _published_slot(c, other, other_ids, start)
    assert _post(c, BOOKINGS, overlap, {"slot_id": overlap_slot}).status_code == 201
    for offset in range(1, 6):
        other_slot = _published_slot(c, other, other_ids, start + timedelta(hours=offset))
        booked = _post(c, BOOKINGS, full, {"slot_id": other_slot})
        assert booked.status_code == 201, booked.text

    # Add exactly in order, so a missing overlap or quota predicate chooses the wrong account.
    for customer in (overlap, full, eligible):
        entry = c.post(WAITLIST, headers=customer, json={
            "service_id": ids["service_id"], "day": start.date().isoformat(),
        })
        assert entry.status_code == 201, entry.text
    offer = _post(c, WAITLIST + "/staff/offers", owner, {"slot_id": offered_slot})
    assert offer.status_code == 201, offer.text
    for skipped in (overlap, full):
        assert c.get(OFFERS, headers=skipped).json() == {"items": []}
    customer_offers = c.get(OFFERS, headers=eligible).json()
    assert customer_offers == {"items": [offer.json()]}
    assert c.get(BOOKINGS, headers=eligible).json() == []


def test_new_conflict_racing_offer_accept_cannot_double_book_account(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c, timezone="UTC")
    other, other_ids = setup(c, timezone="UTC")
    customer = login(c)
    start = datetime.now(UTC) + timedelta(hours=2)
    offered_slot = _published_slot(c, owner, ids, start)
    normal_slot = _published_slot(c, other, other_ids, start)
    offer = _hold(c, owner, customer, ids["service_id"], start, offered_slot)
    accept = f"{OFFERS}/{offer['id']}/accept"
    barrier = Barrier(2)

    def submit(path: str, payload: dict):
        barrier.wait(timeout=10)
        return _post(c, path, customer, payload, str(uuid4()))

    with ThreadPoolExecutor(max_workers=2) as pool:
        accepted = pool.submit(submit, accept, {"expected_version": offer["version"]})
        ordinary = pool.submit(submit, BOOKINGS, {"slot_id": normal_slot})
        results = [accepted.result(), ordinary.result()]
    assert sorted(r.status_code for r in results) == [201, 409]
    assert next(r for r in results if r.status_code == 409).json()["code"] == "CUSTOMER_OVERLAP"
    bookings = c.get(BOOKINGS, headers=customer).json()
    assert len(bookings) == 1 and bookings[0]["status"] == "confirmed"
