"""Verify waitlist scoping, no slot side effects, limits and race handling in PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app import appointment_waitlist_api
from app.models import AppointmentWaitlist

from test_schedule_api import login, schedule_client as booking_fixture, setup
from test_service_modes import _member

schedule_client = booking_fixture
PATH = "/api/v1/appointment-waitlist"
FIELDS = {"id", "service_id", "business", "service", "day", "status", "version"}


def test_waitlist_is_tenant_scoped_private_and_safe_for_sold_out_service(schedule_client: TestClient) -> None:
    c = schedule_client
    owner, ids = setup(c)
    other, other_ids = setup(c)
    customer, outsider = login(c), login(c)
    counter_staff = _member(c, owner, "counter_staff")
    receptionist = _member(c, owner, "receptionist")
    starts = datetime.now(UTC) + timedelta(hours=3)
    day = starts.astimezone(ZoneInfo("Asia/Kolkata")).date().isoformat()
    slot = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": starts.isoformat(), "allocation": "appointment", "published": True, "buffer_min": 0,
    })
    assert slot.status_code == 201, slot.text
    booking = c.post("/api/v1/schedule/bookings", headers=outsider | {"Idempotency-Key": str(uuid4())},
                     json={"slot_id": slot.json()["id"]})
    assert booking.status_code == 201, booking.text
    options = c.get(PATH + "/options", params={"service_id": ids["service_id"], "limit": 1})
    assert options.status_code == 200, options.text
    assert options.json() == {"items": [{"service_id": ids["service_id"], "timezone": "Asia/Kolkata",
                                        "business": "Synthetic salon", "service": "Synthetic service"}]}
    assert c.get(PATH + "/options", params={"limit": 51}).status_code == 422

    payload = {"service_id": ids["service_id"], "day": day}
    assert c.get(PATH).status_code == 401
    assert c.post(PATH, json=payload).status_code == 401
    assert c.post(PATH, headers=customer, json=payload | {"day": 7}).status_code == 422
    assert c.post(PATH, headers=customer, json=payload | {"name": "never accepted"}).status_code == 422

    with ThreadPoolExecutor(max_workers=3) as pool:
        joined = list(pool.map(lambda _: c.post(PATH, headers=customer, json=payload), range(3)))
    assert [r.status_code for r in joined] == [201, 201, 201]
    entry = joined[0].json()
    assert all(r.json() == entry for r in joined)
    assert set(entry) == FIELDS and entry["status"] == "waiting" and entry["version"] == 1
    assert joined[0].headers["Cache-Control"] == "no-store"
    assert c.get(PATH, headers=customer).json() == {"items": [entry], "next_after": None}
    assert c.get(PATH, headers=outsider).json() == {"items": [], "next_after": None}
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == []
    existing = c.get("/api/v1/schedule/bookings", headers=outsider).json()
    assert [(b["id"], b["status"]) for b in existing] == [(booking.json()["id"], "confirmed")]

    for staff in (owner, receptionist):
        assert c.get(PATH + "/staff", headers=staff, params=payload).json() == {"items": [entry]}
    assert c.get(PATH + "/staff", headers=counter_staff, params=payload).status_code == 403
    assert c.get(PATH + "/staff", headers=other, params=payload).status_code == 404
    empty = c.get(PATH + "/staff", headers=other, params=payload | {"service_id": other_ids["service_id"]})
    assert empty.json() == {"items": []}
    cancel = PATH + f"/{entry['id']}/cancel"
    assert c.patch(cancel, headers=owner, json={"expected_version": 1}).status_code == 404
    assert c.patch(cancel, headers=outsider, json={"expected_version": 1}).status_code == 404
    assert c.patch(cancel, headers=customer, json={"expected_version": 99}).json()["code"] == "STALE_VERSION"
    cancelled = c.patch(cancel, headers=customer, json={"expected_version": 1})
    assert cancelled.json() == entry | {"version": 2, "status": "cancelled"}
    rejoined = c.post(PATH, headers=customer, json=payload)
    assert rejoined.status_code == 201 and rejoined.json()["id"] != entry["id"]


def test_waitlist_user_cap_serializes_across_tenants_and_expires_by_local_day(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    _, west = setup(c, timezone="Pacific/Honolulu")
    _, east = setup(c, timezone="Asia/Kolkata")
    customer = login(c)
    now = datetime(2033, 8, 11, 3, 0, tzinfo=UTC)

    class WaitlistClock(datetime):
        stamp: datetime

        @classmethod
        def now(cls, tz=None):
            return cls.stamp.astimezone(tz)

    WaitlistClock.stamp = now
    monkeypatch.setattr(appointment_waitlist_api, "datetime", WaitlistClock)
    initial = now.astimezone(ZoneInfo("Pacific/Honolulu")).date()
    due = [{"service_id": west["service_id"], "day": (initial + timedelta(days=offset)).isoformat()}
           for offset in range(5)] + [{"service_id": east["service_id"], "day": (initial + timedelta(days=1)).isoformat()}]
    west_day = due[0]
    assert c.post(PATH, headers=customer, json=west_day | {
        "day": (initial - timedelta(days=1)).isoformat()}).json()["code"] == "WAITLIST_DAY_OUT_OF_RANGE"
    assert c.post(PATH, headers=customer, json=west_day | {
        "day": (initial + timedelta(days=31)).isoformat()}).json()["code"] == "WAITLIST_DAY_OUT_OF_RANGE"
    assert c.post(PATH, headers=customer, json=west_day).status_code == 201
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda payload: c.post(PATH, headers=customer, json=payload), due[1:]))
    assert sorted(r.status_code for r in results) == [201]*4 + [409]
    assert next(r for r in results if r.status_code == 409).json()["code"] == "WAITLIST_CUSTOMER_LIMIT"
    assert c.post(PATH, headers=customer, json=west_day).status_code == 201
    WaitlistClock.stamp = now + timedelta(hours=10)
    assert "expired" in [entry["status"] for entry in c.get(PATH, headers=customer).json()["items"]]
    assert c.post(PATH, headers=customer, json=west_day | {
        "day": (initial + timedelta(days=31)).isoformat()}).status_code == 201


def test_waitlist_service_cap_and_disabled_mode_keep_existing_entry_cancellable(
    schedule_client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = schedule_client
    owner, ids = setup(c)
    first, second = login(c), login(c)
    now = datetime.now(UTC)
    day = now.astimezone(ZoneInfo("Asia/Kolkata")).date()
    payload = {"service_id": ids["service_id"], "day": day.isoformat()}
    monkeypatch.setattr(appointment_waitlist_api, "SERVICE_DAY_CAP", 1)
    created = c.post(PATH, headers=first, json=payload)
    assert created.status_code == 201
    assert c.post(PATH, headers=first, json=payload).json() == created.json()
    assert c.post(PATH, headers=second, json=payload).json()["code"] == "WAITLIST_SERVICE_DAY_LIMIT"
    next_day = (day + timedelta(days=1)).isoformat()
    assert c.post(PATH, headers=second, json=payload | {"day": next_day}).status_code == 201

    reserve = c.post("/api/v1/schedule/slots", headers=owner, json=ids | {
        "starts_at": (now + timedelta(hours=2)).isoformat(), "allocation": "walk_in", "buffer_min": 0,
    })
    assert reserve.status_code == 201, reserve.text
    counter = c.post("/api/v1/queue/counters", headers=owner, json={"name": "Desk", "service_id": ids["service_id"]})
    assert counter.status_code == 201, counter.text
    member = c.get("/api/v1/staff/members", headers=owner).json()[0]
    assignment = f"/api/v1/queue/counters/{counter.json()['id']}/assignments/{member['user_id']}"
    assert c.put(assignment, headers=owner, json={"assigned": True}).status_code == 200
    switched = c.patch(f"/api/v1/services/{ids['service_id']}/mode", headers=owner,
                       json={"expected_version": 1, "mode": "queue_only"})
    assert switched.status_code == 200, switched.text
    assert c.get(PATH + "/options", params=ids).json() == {"items": []}
    conflict = c.post(PATH, headers=second, json=payload)
    assert conflict.status_code == 409 and conflict.json()["code"] == "SERVICE_MODE_CONFLICT"
    assert c.get(PATH, headers=first).json() == {"items": [created.json()], "next_after": None}
    cancel = PATH + f"/{created.json()['id']}/cancel"
    result = c.patch(cancel, headers=first, json={"expected_version": 1})
    assert result.status_code == 200 and result.json()["status"] == "cancelled"


def test_customer_waitlist_cursor_orders_without_duplicates_and_hides_foreign_anchors(
    schedule_client: TestClient,
) -> None:
    c = schedule_client
    _, ids = setup(c)
    customer, outsider = login(c), login(c)
    now = datetime.now(UTC)
    today = now.astimezone(ZoneInfo("Asia/Kolkata")).date()

    def join(actor: dict, days: int) -> dict:
        response = c.post(PATH, headers=actor, json={
            "service_id": ids["service_id"], "day": (today + timedelta(days=days)).isoformat(),
        })
        assert response.status_code == 201, response.text
        return response.json()

    # Both statuses have tied issuance times, and cancelled rows are newer than active ones.
    # The page boundary must still follow the complete priority/time/UUID ordering.
    active = [join(customer, n) for n in range(1, 4)]
    cancelled = []
    for n in range(4, 6):
        entry = join(customer, n)
        result = c.patch(f"{PATH}/{entry['id']}/cancel", headers=customer, json={"expected_version": 1})
        assert result.status_code == 200, result.text
        cancelled.append(result.json())
    foreign = join(outsider, 1)
    own_ids = [UUID(entry["id"]) for entry in active + cancelled]
    with Session(c.app.state.engine) as db, db.begin():
        for group, stamp in ((active, now - timedelta(minutes=2)), (cancelled, now - timedelta(minutes=1))):
            db.execute(update(AppointmentWaitlist).where(
                AppointmentWaitlist.id.in_([UUID(entry["id"]) for entry in group]),
            ).values(created_at=stamp))

    def ledger() -> list:
        with Session(c.app.state.engine) as db:
            return list(db.execute(select(
                AppointmentWaitlist.id, AppointmentWaitlist.status, AppointmentWaitlist.version,
                AppointmentWaitlist.created_at, AppointmentWaitlist.cancelled_at,
            ).where(AppointmentWaitlist.id.in_(own_ids)).order_by(AppointmentWaitlist.id)))

    baseline = ledger()
    expected = sorted(active, key=lambda entry: UUID(entry["id"]), reverse=True) + sorted(
        cancelled, key=lambda entry: UUID(entry["id"]), reverse=True,
    )
    seen = []
    after = None
    for page_index in range(3):
        response = c.get(PATH, headers=customer, params={"limit": 2} | ({"after": after} if after else {}))
        assert response.status_code == 200, response.text
        assert response.headers["Cache-Control"] == "no-store"
        page = response.json()
        assert page == {
            "items": expected[page_index * 2:page_index * 2 + 2],
            "next_after": expected[page_index * 2 + 1]["id"] if page_index < 2 else None,
        }
        seen.extend(entry["id"] for entry in page["items"])
        after = page["next_after"]
    assert len(seen) == len(set(seen)) == len(own_ids)
    assert c.get(PATH, headers=customer).json() == {"items": expected, "next_after": None}
    assert c.get(PATH, headers=customer, params={"after": expected[-1]["id"]}).json() == {
        "items": [], "next_after": None,
    }

    denied = c.get(PATH, headers=customer, params={"after": foreign["id"]})
    absent = c.get(PATH, headers=customer, params={"after": str(uuid4())})
    assert denied.status_code == absent.status_code == 404
    assert denied.json()["code"] == absent.json()["code"] == "RESOURCE_NOT_FOUND"
    assert denied.json()["message"] == absent.json()["message"]
    for params in ({"limit": 0}, {"limit": 101}, {"after": "not-a-uuid"}):
        assert c.get(PATH, headers=customer, params=params).status_code == 422
    assert ledger() == baseline
    assert c.get("/api/v1/schedule/bookings", headers=customer).json() == []


def test_walk_in_only_mode_revokes_offer_and_reopen_preserves_eligible_fifo(
    schedule_client: TestClient,
) -> None:
    from test_appointment_offers import OFFERS, _issue, _join, _slot

    c = schedule_client
    now = datetime.now(UTC)
    owner, ids = setup(c, timezone="UTC")
    first, second, visitor = login(c), login(c), login(c)
    start = now + timedelta(days=2)
    offer_slot = _slot(c, owner, ids, start)
    retained_slot = _slot(c, owner, ids, start + timedelta(hours=1))
    bookings = "/api/v1/schedule/bookings"
    kept = c.post(bookings, headers=visitor | {"Idempotency-Key": uuid4().hex}, json={"slot_id": retained_slot})
    assert kept.status_code == 201, kept.text
    first_entry, second_entry = [_join(c, customer, ids, start) for customer in (first, second)]
    first_offer = _issue(c, owner, offer_slot)
    assert first_offer.status_code == 201, first_offer.text
    old = first_offer.json()
    assert c.get(OFFERS, headers=first).json() == {"items": [old]}
    assert c.get(OFFERS, headers=second).json() == {"items": []}

    _slot(c, owner, ids, now + timedelta(hours=2), published=False, allocation="walk_in")
    counter = c.post("/api/v1/queue/counters", headers=owner, json={"name": "Walk-in desk", "service_id": ids["service_id"]})
    assert counter.status_code == 201, counter.text
    [member] = c.get("/api/v1/staff/members", headers=owner).json()
    assignment = c.put(
        f"/api/v1/queue/counters/{counter.json()['id']}/assignments/{member['user_id']}",
        headers=owner, json={"assigned": True},
    )
    assert assignment.status_code == 200, assignment.text
    mode = f"/api/v1/services/{ids['service_id']}/mode"
    switched = c.patch(mode, headers=owner, json={"expected_version": 1, "mode": "queue_only"})
    assert switched.status_code == 200, switched.text
    revoked = old | {"status": "revoked", "version": old["version"] + 1}
    assert c.get(OFFERS, headers=first).json() == {"items": [revoked]}
    unavailable = _issue(c, owner, offer_slot)
    assert unavailable.status_code == 409 and unavailable.json()["code"] == "SLOT_UNAVAILABLE", unavailable.text
    for customer, entry in ((first, first_entry), (second, second_entry)):
        assert c.get(PATH, headers=customer).json() == {"items": [entry], "next_after": None}
        assert c.get(bookings, headers=customer).json() == []
    assert c.get(bookings, headers=visitor).json() == [kept.json()]

    hybrid = c.patch(mode, headers=owner, json={"expected_version": 2, "mode": "hybrid"})
    assert hybrid.status_code == 200, hybrid.text
    assert c.get(OFFERS, headers=first).json() == {"items": [revoked]}
    old_attempt = c.post(f"{OFFERS}/{old['id']}/accept",
                         headers=first | {"Idempotency-Key": uuid4().hex},
                         json={"expected_version": revoked["version"]})
    assert old_attempt.status_code == 409 and old_attempt.json()["code"] == "OFFER_NOT_ACTIVE", old_attempt.text

    issued = _issue(c, owner, offer_slot)
    assert issued.status_code == 201 and issued.json()["id"] != old["id"], issued.text
    fresh = issued.json()
    # The first customer already had this exact slot once, so the next eligible
    # customer receives it. A different slot still goes first to the older entry.
    assert c.get(OFFERS, headers=first).json() == {"items": [revoked]}
    assert c.get(OFFERS, headers=second).json() == {"items": [fresh]}
    another_slot = _slot(c, owner, ids, start + timedelta(hours=2))
    alternative = _issue(c, owner, another_slot)
    assert alternative.status_code == 201, alternative.text
    assert c.get(OFFERS, headers=first).json() == {"items": [alternative.json(), revoked]}
    assert c.get(OFFERS, headers=second).json() == {"items": [fresh]}
    assert c.get(bookings, headers=first).json() == []
    assert c.get(bookings, headers=second).json() == []
    accepted = c.post(f"{OFFERS}/{fresh['id']}/accept",
                      headers=second | {"Idempotency-Key": uuid4().hex},
                      json={"expected_version": fresh["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == offer_slot, accepted.text
    assert c.get(bookings, headers=visitor).json() == [kept.json()]


def test_offer_fifo_uses_kolkata_visit_day_when_two_slots_share_one_utc_date(
    schedule_client: TestClient,
) -> None:
    from test_appointment_offers import OFFERS, _issue, _slot

    c = schedule_client
    zone = ZoneInfo("Asia/Kolkata")
    owner, ids = setup(c, timezone=zone.key)
    earlier_guest, first_next_day, second_next_day = [login(c) for _ in range(3)]
    tomorrow = datetime.now(zone).date() + timedelta(days=3)
    midnight = datetime.combine(tomorrow, datetime.min.time(), tzinfo=zone)
    earlier_start, later_start = midnight - timedelta(minutes=30), midnight + timedelta(minutes=5)
    assert earlier_start.astimezone(UTC).date() == later_start.astimezone(UTC).date()
    assert earlier_start.date() != later_start.date()
    early_slot, late_slot = [_slot(c, owner, ids, start) for start in (earlier_start, later_start)]

    def join(customer: dict, start: datetime) -> dict:
        response = c.post(PATH, headers=customer, json={
            "service_id": ids["service_id"], "day": start.date().isoformat(),
        })
        assert response.status_code == 201, response.text
        return response.json()

    earlier = join(earlier_guest, earlier_start)
    first = join(first_next_day, later_start)
    second = join(second_next_day, later_start)
    assert earlier["day"] != first["day"] == second["day"]

    issued = _issue(c, owner, late_slot)
    assert issued.status_code == 201, issued.text
    offer = issued.json()
    assert offer["timezone"] == zone.key and datetime.fromisoformat(offer["starts_at"]) == later_start
    assert c.get(OFFERS, headers=first_next_day).json() == {"items": [offer]}
    for guest in (earlier_guest, second_next_day):
        assert c.get(OFFERS, headers=guest).json() == {"items": []}
    declined = c.patch(f"{OFFERS}/{offer['id']}/decline", headers=first_next_day,
                       json={"expected_version": offer["version"]})
    assert declined.status_code == 200 and declined.json()["status"] == "declined", declined.text

    next_offer = _issue(c, owner, late_slot)
    assert next_offer.status_code == 201, next_offer.text
    previous_day = _issue(c, owner, early_slot)
    assert previous_day.status_code == 201, previous_day.text
    assert c.get(OFFERS, headers=second_next_day).json() == {"items": [next_offer.json()]}
    assert c.get(OFFERS, headers=earlier_guest).json() == {"items": [previous_day.json()]}
    assert c.get(OFFERS, headers=first_next_day).json() == {"items": [declined.json()]}
    bookings = "/api/v1/schedule/bookings"
    for guest in (earlier_guest, first_next_day, second_next_day):
        assert c.get(bookings, headers=guest).json() == []
    fresh = next_offer.json()
    accepted = c.post(f"{OFFERS}/{fresh['id']}/accept", headers=second_next_day | {
        "Idempotency-Key": uuid4().hex,
    }, json={"expected_version": fresh["version"]})
    assert accepted.status_code == 201 and accepted.json()["slot"]["id"] == late_slot, accepted.text
    assert c.get(bookings, headers=earlier_guest).json() == []
    assert c.get(OFFERS, headers=earlier_guest).json() == {"items": [previous_day.json()]}
